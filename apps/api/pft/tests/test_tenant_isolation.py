"""Cross-tenant isolation tests.

Every other test module exercises a single user, so nothing verified that user B
cannot reach user A's data. For a self-hosted, multi-user finance app that is the
guarantee that matters most, so it gets its own suite.

Each test is written so that a regression produces a failure naming the exact
endpoint that leaked.
"""

from datetime import date
from decimal import Decimal

from django.contrib.auth import get_user_model
from rest_framework import status
from rest_framework.test import APITestCase

from pft.models import (
    Account,
    AICategorizationSettings,
    Category,
    LedgerPosting,
    LedgerTransaction,
    NotificationPreference,
    Payee,
    SavingsGoal,
    ScheduledTransaction,
    SyncConnection,
    SyncConnectionAccount,
)
from pft.tests.helpers import personal_budget_file, rows

User = get_user_model()


class TenantFixture:
    """A user plus the finance objects auto-created for them on signup."""

    def __init__(self, email):
        self.user = User.objects.create_user(
            email=email, username=email, password="StrongPass123!"
        )
        self.budget_file = personal_budget_file(self.user)
        self.account = Account.objects.get(budget_file=self.budget_file, name="Cash")
        self.category = Category.objects.filter(
            budget_file=self.budget_file, kind=Category.KIND_EXPENSE
        ).first()
        self.payee = Payee.objects.create(
            budget_file=self.budget_file, name=f"Payee {email}"
        )
        self.savings_goal = SavingsGoal.objects.create(
            budget_file=self.budget_file,
            account=self.account,
            name=f"Goal {email}",
            target_amount=Decimal("1000.00"),
        )


class TenantIsolationTestCase(APITestCase):
    def setUp(self):
        self.alice = TenantFixture("alice@example.com")
        self.bob = TenantFixture("bob@example.com")
        self.client.force_authenticate(user=self.bob.user)

    def as_alice(self):
        self.client.force_authenticate(user=self.alice.user)

    def as_bob(self):
        self.client.force_authenticate(user=self.bob.user)


class FinanceApiIsolationTests(TenantIsolationTestCase):
    """/api/v1/finance/* - the double-entry ledger endpoints."""

    def other_tenant_detail_urls(self):
        alice = self.alice
        return {
            "budget-files": f"/api/v1/finance/budget-files/{alice.budget_file.id}/",
            "accounts": f"/api/v1/finance/accounts/{alice.account.id}/",
            "categories": f"/api/v1/finance/categories/{alice.category.id}/",
            "payees": f"/api/v1/finance/payees/{alice.payee.id}/",
            "savings-goals": f"/api/v1/finance/savings-goals/{alice.savings_goal.id}/",
        }

    def test_detail_endpoints_hide_other_tenants(self):
        for name, url in self.other_tenant_detail_urls().items():
            with self.subTest(resource=name):
                self.assertEqual(
                    self.client.get(url).status_code,
                    status.HTTP_404_NOT_FOUND,
                )
                self.assertEqual(
                    self.client.delete(url).status_code,
                    status.HTTP_404_NOT_FOUND,
                )

    def test_cannot_query_another_tenants_payee_suggested_category(self):
        """The custom @action isn't covered by other_tenant_detail_urls's get/delete table."""
        response = self.client.get(
            f"/api/v1/finance/payees/{self.alice.payee.id}/suggested-category/"
        )
        self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)

    def test_list_endpoints_only_return_own_rows(self):
        cases = {
            "budget-files": (self.bob.budget_file.id, self.alice.budget_file.id),
            "accounts": (self.bob.account.id, self.alice.account.id),
            "payees": (self.bob.payee.id, self.alice.payee.id),
            "savings-goals": (self.bob.savings_goal.id, self.alice.savings_goal.id),
        }
        for resource, (mine, theirs) in cases.items():
            with self.subTest(resource=resource):
                response = self.client.get(f"/api/v1/finance/{resource}/")
                self.assertEqual(response.status_code, status.HTTP_200_OK)
                returned = {row["id"] for row in rows(response)}
                self.assertIn(mine, returned)
                self.assertNotIn(theirs, returned)

    def test_cannot_create_a_transaction_in_another_tenants_budget_file(self):
        payload = {
            "budget_file": self.alice.budget_file.id,
            "transaction_date": "2026-03-10",
            "memo": "Trespassing",
            "postings": [
                {"account": self.alice.account.id, "amount": "-5.00", "sort_order": 0},
                {
                    "category": self.alice.category.id,
                    "amount": "5.00",
                    "sort_order": 1,
                },
            ],
        }
        response = self.client.post(
            "/api/v1/finance/transactions/", payload, format="json"
        )
        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertFalse(
            LedgerTransaction.objects.filter(
                budget_file=self.alice.budget_file
            ).exists()
        )

    def test_bulk_update_cannot_attach_another_tenants_payee(self):
        """Regression: `payee` was applied as a raw id with no ownership check."""
        ledger_tx = LedgerTransaction.objects.create(
            budget_file=self.bob.budget_file,
            transaction_date=date(2026, 3, 10),
            memo="mine",
        )
        response = self.client.post(
            "/api/v1/finance/transactions/bulk-update/",
            {"ids": [ledger_tx.id], "updates": {"payee": self.alice.payee.id}},
            format="json",
        )
        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        ledger_tx.refresh_from_db()
        self.assertIsNone(ledger_tx.payee_id)

    def test_scheduled_transaction_cannot_post_to_another_tenants_account(self):
        """Regression: template account_id/category_id were trusted verbatim."""
        schedule = ScheduledTransaction.objects.create(
            budget_file=self.bob.budget_file,
            name="Rent",
            is_active=True,
            start_date=date(2026, 3, 1),
            next_run_date=date(2026, 3, 1),
            frequency=ScheduledTransaction.FREQ_MONTHLY,
            interval=1,
            transaction_template={
                "memo": "Rent",
                "postings": [
                    {"account_id": self.alice.account.id, "amount": "-100.00"},
                    {"category_id": self.bob.category.id, "amount": "100.00"},
                ],
            },
        )

        response = self.client.post(
            "/api/v1/finance/scheduled-transactions/run-due/",
            {"run_date": "2026-03-02"},
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertFalse(
            LedgerPosting.objects.filter(account=self.alice.account).exists(),
            msg="a schedule wrote a posting into another tenant's account",
        )
        schedule.refresh_from_db()
        self.assertIsNone(schedule.last_run_at)

    def test_cannot_create_a_savings_goal_targeting_another_tenants_account(self):
        response = self.client.post(
            "/api/v1/finance/savings-goals/",
            {
                "budget_file": self.bob.budget_file.id,
                "account": self.alice.account.id,
                "name": "Sneaky goal",
                "target_amount": "500.00",
            },
            format="json",
        )
        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertFalse(SavingsGoal.objects.filter(name="Sneaky goal").exists())

    def test_ai_categorization_settings_are_not_reachable_for_another_tenant(self):
        for method, url in (
            (
                "get",
                f"/api/v1/finance/ai-categorization/settings/?budget_file={self.alice.budget_file.id}",
            ),
            ("post", "/api/v1/finance/ai-categorization/set-api-key/"),
            ("post", "/api/v1/finance/ai-categorization/test/"),
        ):
            with self.subTest(url=url):
                if method == "get":
                    response = self.client.get(url)
                else:
                    response = self.client.post(
                        url, {"budget_file": self.alice.budget_file.id}, format="json"
                    )
                self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)
        self.assertFalse(
            AICategorizationSettings.objects.filter(
                budget_file=self.alice.budget_file
            ).exists(),
            msg="a 404 must not have side-effect-created a settings row for another tenant's budget file",
        )

    def test_report_run_rejects_another_tenants_budget_file(self):
        response = self.client.post(
            "/api/v1/finance/reports/run/",
            {"budget_file": self.alice.budget_file.id, "report_type": "net_worth"},
            format="json",
        )
        self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)


class MalformedInputTests(TenantIsolationTestCase):
    """Bad input should be a 400, never a 500."""

    def test_balances_rejects_a_malformed_date(self):
        response = self.client.get(
            f"/api/v1/finance/budget-files/{self.bob.budget_file.id}/balances/?as_of=not-a-date"
        )
        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)

    def test_report_rejects_a_malformed_date(self):
        response = self.client.post(
            "/api/v1/finance/reports/run/",
            {
                "budget_file": self.bob.budget_file.id,
                "report_type": "cash_flow",
                "start_date": "13/13/2026",
            },
            format="json",
        )
        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)

    def test_run_due_rejects_a_malformed_date(self):
        response = self.client.post(
            "/api/v1/finance/scheduled-transactions/run-due/",
            {"run_date": "yesterday"},
            format="json",
        )
        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)


class UnauthenticatedAccessTests(APITestCase):
    """Nothing but registration, tokens, docs and health is public."""

    PROTECTED_URLS = [
        "/api/v1/me/",
        "/api/v1/finance/budget-files/",
        "/api/v1/finance/accounts/",
        "/api/v1/finance/categories/",
        "/api/v1/finance/transactions/",
        "/api/v1/finance/postings/",
        "/api/v1/finance/payees/",
        "/api/v1/finance/tags/",
        "/api/v1/finance/budget-months/",
        "/api/v1/finance/envelope-assignments/",
        "/api/v1/finance/scheduled-transactions/",
        "/api/v1/finance/rules/",
        "/api/v1/finance/reports/",
        "/api/v1/finance/exports/",
        "/api/v1/finance/backups/",
        "/api/v1/finance/imports/",
    ]

    def test_protected_endpoints_require_authentication(self):
        for url in self.PROTECTED_URLS:
            with self.subTest(url=url):
                self.assertEqual(
                    self.client.get(url).status_code,
                    status.HTTP_401_UNAUTHORIZED,
                )

    def test_healthz_is_public(self):
        self.assertEqual(self.client.get("/healthz/").status_code, status.HTTP_200_OK)


class OrganizationSharingTests(TenantIsolationTestCase):
    """The new boundary: sharing happens through org membership and roles."""

    def add_bob_to_alices_org(self, role):
        from pft.models import Membership

        return Membership.objects.create(
            organization=self.alice.budget_file.organization,
            user=self.bob.user,
            role=role,
        )

    def test_membership_grants_read(self):
        self.add_bob_to_alices_org(role="member")
        response = self.client.get(f"/api/v1/finance/accounts/{self.alice.account.id}/")
        self.assertEqual(response.status_code, status.HTTP_200_OK)

    def test_membership_grants_write(self):
        self.add_bob_to_alices_org(role="member")
        response = self.client.post(
            "/api/v1/finance/transactions/",
            {
                "budget_file": self.alice.budget_file.id,
                "transaction_date": "2026-03-10",
                "memo": "Shared entry",
                "postings": [
                    {
                        "account": self.alice.account.id,
                        "amount": "-5.00",
                        "sort_order": 0,
                    },
                    {
                        "category": self.alice.category.id,
                        "amount": "5.00",
                        "sort_order": 1,
                    },
                ],
            },
            format="json",
        )
        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.data)

    def test_viewer_can_read_but_not_write(self):
        self.add_bob_to_alices_org(role="viewer")

        read = self.client.get(f"/api/v1/finance/accounts/{self.alice.account.id}/")
        self.assertEqual(read.status_code, status.HTTP_200_OK)

        write = self.client.post(
            "/api/v1/finance/transactions/",
            {
                "budget_file": self.alice.budget_file.id,
                "transaction_date": "2026-03-10",
                "memo": "Viewer trespass",
                "postings": [
                    {
                        "account": self.alice.account.id,
                        "amount": "-5.00",
                        "sort_order": 0,
                    },
                    {
                        "category": self.alice.category.id,
                        "amount": "5.00",
                        "sort_order": 1,
                    },
                ],
            },
            format="json",
        )
        self.assertEqual(write.status_code, status.HTTP_400_BAD_REQUEST)

        delete = self.client.delete(
            f"/api/v1/finance/accounts/{self.alice.account.id}/"
        )
        self.assertEqual(delete.status_code, status.HTTP_403_FORBIDDEN)

    def test_non_membership_still_hides_everything(self):
        # Bob has no membership in Alice's org: unchanged 404s.
        response = self.client.get(f"/api/v1/finance/accounts/{self.alice.account.id}/")
        self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)

    def test_leaving_revokes_access(self):
        membership = self.add_bob_to_alices_org(role="member")
        self.assertEqual(
            self.client.get(
                f"/api/v1/finance/accounts/{self.alice.account.id}/"
            ).status_code,
            status.HTTP_200_OK,
        )
        membership.delete()
        self.assertEqual(
            self.client.get(
                f"/api/v1/finance/accounts/{self.alice.account.id}/"
            ).status_code,
            status.HTTP_404_NOT_FOUND,
        )


class NotificationPreferenceIsolationTests(TenantIsolationTestCase):
    """NotificationPreference has no id in the URL at all - it's always

    get_or_create(user=request.user) - so there is no "guess another user's
    row's id" attack surface the way there is for ledger models. What's worth
    proving instead: Bob's own GET/PATCH never sees or touches Alice's row.
    """

    def test_bob_get_never_returns_alices_preference(self):
        NotificationPreference.objects.create(
            user=self.alice.user, ntfy_topic="alices-secret-topic"
        )

        response = self.client.get("/api/v1/notifications/preferences/")

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertNotEqual(response.data["ntfy_topic"], "alices-secret-topic")
        self.assertEqual(
            NotificationPreference.objects.get(user=self.bob.user).ntfy_topic, ""
        )

    def test_bobs_patch_never_touches_alices_row(self):
        alice_preference = NotificationPreference.objects.create(
            user=self.alice.user, webhook_enabled=False
        )

        response = self.client.patch(
            "/api/v1/notifications/preferences/",
            # A literal public IP, not a hostname: resolves without a real DNS
            # query (see is_safe_outbound_url), so this test is deterministic
            # without network access.
            {"webhook_enabled": True, "webhook_url": "https://8.8.8.8/hook"},
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        alice_preference.refresh_from_db()
        self.assertFalse(alice_preference.webhook_enabled)


class BankSyncIsolationTests(TenantIsolationTestCase):
    """SyncConnection/SyncConnectionAccount - ROADMAP.md Phase 2. Does not
    extend TenantFixture (every other test in this module would then also
    create these rows) - built directly from self.alice/self.bob instead.
    """

    def setUp(self):
        super().setUp()
        self.alice_connection = SyncConnection.objects.create(
            budget_file=self.alice.budget_file,
            provider=SyncConnection.PROVIDER_SIMPLEFIN,
            status=SyncConnection.STATUS_ACTIVE,
        )
        self.alice_linked = SyncConnectionAccount.objects.create(
            connection=self.alice_connection,
            account=self.alice.account,
            external_account_id="alice-ext-1",
        )

    def test_detail_and_actions_hide_other_tenants_connection(self):
        detail_url = f"/api/v1/finance/sync-connections/{self.alice_connection.id}/"
        self.assertEqual(
            self.client.get(detail_url).status_code, status.HTTP_404_NOT_FOUND
        )
        self.assertEqual(
            self.client.post(f"{detail_url}sync/").status_code,
            status.HTTP_404_NOT_FOUND,
        )
        self.assertEqual(
            self.client.post(f"{detail_url}disconnect/").status_code,
            status.HTTP_404_NOT_FOUND,
        )
        self.assertEqual(
            self.client.delete(detail_url).status_code, status.HTTP_404_NOT_FOUND
        )

    def test_list_only_returns_own_connections(self):
        SyncConnection.objects.create(
            budget_file=self.bob.budget_file, provider=SyncConnection.PROVIDER_SIMPLEFIN
        )
        response = self.client.get("/api/v1/finance/sync-connections/")
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        returned_ids = {row["id"] for row in rows(response)}
        self.assertNotIn(self.alice_connection.id, returned_ids)

    def test_cannot_map_another_tenants_linked_account(self):
        response = self.client.post(
            f"/api/v1/finance/sync-connection-accounts/{self.alice_linked.id}/map/",
            {"account_id": self.bob.account.id},
            format="json",
        )
        self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)
        self.alice_linked.refresh_from_db()
        self.assertEqual(self.alice_linked.account_id, self.alice.account.id)

    def test_cannot_map_own_linked_account_to_another_tenants_local_account(self):
        """Even a connection Bob owns must not let him point it at Alice's account."""
        bob_connection = SyncConnection.objects.create(
            budget_file=self.bob.budget_file, provider=SyncConnection.PROVIDER_SIMPLEFIN
        )
        bob_linked = SyncConnectionAccount.objects.create(
            connection=bob_connection, external_account_id="bob-ext-1"
        )
        response = self.client.post(
            f"/api/v1/finance/sync-connection-accounts/{bob_linked.id}/map/",
            {"account_id": self.alice.account.id},
            format="json",
        )
        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        bob_linked.refresh_from_db()
        self.assertIsNone(bob_linked.account)


class DimensionIsolationTests(TenantIsolationTestCase):
    """Subcategories, tags and account selection across the tenant boundary.

    Each of these introduced a new id the client can send (a subcategory on
    a posting, a parent category for a subcategory, tag/account/category ids
    in list and report filters) - exactly the shape every past isolation bug
    here had (see ARCHITECTURE.md).
    """

    def setUp(self):
        super().setUp()
        from pft.models import Subcategory, Tag

        self.alice_sub = Subcategory.objects.create(
            category=self.alice.category, name="Alice only"
        )
        self.alice_tag = Tag.objects.create(
            budget_file=self.alice.budget_file, name="Alice trip"
        )
        self.bob_sub = Subcategory.objects.create(
            category=self.bob.category, name="Bob only"
        )
        tx = LedgerTransaction.objects.create(
            budget_file=self.alice.budget_file,
            transaction_date=date(2026, 3, 1),
            memo="alice secret",
        )
        LedgerPosting.objects.create(
            transaction=tx, account=self.alice.account, amount=Decimal("-9.00")
        )
        LedgerPosting.objects.create(
            transaction=tx,
            category=self.alice.category,
            subcategory=self.alice_sub,
            amount=Decimal("9.00"),
        )
        tx.tags.add(self.alice_tag)

    def bob_posting_payload(self, **category_leg):
        return {
            "budget_file": self.bob.budget_file.id,
            "transaction_date": "2026-03-10",
            "postings": [
                {"account": self.bob.account.id, "amount": "-5.00"},
                {"amount": "5.00", **category_leg},
            ],
        }

    def test_subcategory_lists_and_details_are_scoped(self):
        listed = rows(self.client.get("/api/v1/finance/subcategories/"))
        self.assertEqual([row["id"] for row in listed], [self.bob_sub.id])
        self.assertEqual(
            self.client.get(
                f"/api/v1/finance/subcategories/{self.alice_sub.id}/"
            ).status_code,
            status.HTTP_404_NOT_FOUND,
        )
        self.assertEqual(
            self.client.delete(
                f"/api/v1/finance/subcategories/{self.alice_sub.id}/"
            ).status_code,
            status.HTTP_404_NOT_FOUND,
        )

    def test_cannot_create_a_subcategory_under_another_tenants_category(self):
        response = self.client.post(
            "/api/v1/finance/subcategories/",
            {"category": self.alice.category.id, "name": "Trespass"},
            format="json",
        )
        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)

    def test_cannot_move_own_subcategory_under_another_tenants_category(self):
        response = self.client.patch(
            f"/api/v1/finance/subcategories/{self.bob_sub.id}/",
            {"category": self.alice.category.id},
            format="json",
        )
        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.bob_sub.refresh_from_db()
        self.assertEqual(self.bob_sub.category_id, self.bob.category.id)

    def test_cannot_post_with_another_tenants_subcategory(self):
        response = self.client.post(
            "/api/v1/finance/transactions/",
            self.bob_posting_payload(
                category=self.bob.category.id, subcategory=self.alice_sub.id
            ),
            format="json",
        )
        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)

    def test_cannot_tag_with_another_tenants_tag(self):
        payload = self.bob_posting_payload(category=self.bob.category.id)
        payload["tags"] = [self.alice_tag.id]
        response = self.client.post(
            "/api/v1/finance/transactions/", payload, format="json"
        )
        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)

    def test_tag_lists_are_scoped(self):
        listed = rows(self.client.get("/api/v1/finance/tags/"))
        self.assertNotIn(self.alice_tag.id, [row["id"] for row in listed])

    def test_transaction_filters_never_reach_other_tenants(self):
        for params in (
            {"account": self.alice.account.id},
            {"category": self.alice.category.id},
            {"subcategory": self.alice_sub.id},
            {"tags": self.alice_tag.id},
        ):
            with self.subTest(params=params):
                response = self.client.get("/api/v1/finance/transactions/", params)
                self.assertEqual(response.status_code, status.HTTP_200_OK)
                self.assertEqual(rows(response), [])

    def test_report_filters_reject_other_tenants_ids(self):
        for report_type, key, value in (
            ("category_breakdown", "account_ids", self.alice.account.id),
            ("category_breakdown", "category_ids", self.alice.category.id),
            ("category_breakdown", "subcategory_ids", self.alice_sub.id),
            ("tag_spending", "tag_ids", self.alice_tag.id),
            ("account_summary", "account_ids", self.alice.account.id),
            ("cash_flow", "tag_ids", self.alice_tag.id),
        ):
            with self.subTest(report_type=report_type, key=key):
                response = self.client.post(
                    "/api/v1/finance/reports/run/",
                    {
                        "budget_file": self.bob.budget_file.id,
                        "report_type": report_type,
                        "start_date": "2026-01-01",
                        "end_date": "2026-12-31",
                        key: [value],
                    },
                    format="json",
                )
                self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)

    def test_tag_report_on_own_file_never_includes_other_tenants_rows(self):
        response = self.client.post(
            "/api/v1/finance/reports/run/",
            {
                "budget_file": self.bob.budget_file.id,
                "report_type": "tag_spending",
                "start_date": "2026-01-01",
                "end_date": "2026-12-31",
            },
            format="json",
        )
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(response.data["tags"], [])
        self.assertEqual(response.data["transactions"], [])

    def test_viewer_cannot_create_or_delete_subcategories_or_tags(self):
        from pft.models import Membership

        Membership.objects.create(
            organization=self.alice.budget_file.organization,
            user=self.bob.user,
            role="viewer",
        )
        read = self.client.get(f"/api/v1/finance/subcategories/{self.alice_sub.id}/")
        self.assertEqual(read.status_code, status.HTTP_200_OK)

        create = self.client.post(
            "/api/v1/finance/subcategories/",
            {"category": self.alice.category.id, "name": "Viewer"},
            format="json",
        )
        self.assertEqual(create.status_code, status.HTTP_400_BAD_REQUEST)
        for url in (
            f"/api/v1/finance/subcategories/{self.alice_sub.id}/?detach=true",
            f"/api/v1/finance/tags/{self.alice_tag.id}/",
            f"/api/v1/finance/categories/{self.alice.category.id}/",
        ):
            with self.subTest(url=url):
                self.assertEqual(
                    self.client.delete(url).status_code, status.HTTP_403_FORBIDDEN
                )

    def test_category_reassign_target_must_be_in_the_same_file(self):
        response = self.client.delete(
            f"/api/v1/finance/categories/{self.bob.category.id}/"
            f"?reassign_to={self.alice.category.id}"
        )
        # Bob's category is unused, so it would delete - but the target is
        # validated first and must be refused rather than ignored.
        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
