"""Subcategories, transaction tags and account selection.

Three features that share one shape: an optional dimension on the ledger that
must never weaken the double-entry invariants, and that reports must be able
to slice by without counting anything twice.

- Subcategories are a second level under Category, carried on the category
  leg (`LedgerPosting.subcategory`); the parent category stays on the posting,
  so every pre-existing report and budget keeps reading the same numbers.
- Tags attach to the transaction (`LedgerTransactionTag`), so a split
  transaction tagged for a trip keeps its per-category breakdown.
- "Choosing an account" is choosing which account the balancing posting goes
  to - there is no account column on a transaction to drift out of sync.

Cross-tenant cases for all three live in test_tenant_isolation.py, as
CONTRIBUTING.md asks.
"""

from datetime import date
from decimal import Decimal

from django.contrib.auth import get_user_model
from django.db import IntegrityError, transaction
from rest_framework import status
from rest_framework.test import APITestCase

from pft.finance_services import run_export_job
from pft.models import (
    Account,
    Category,
    EnvelopeAssignment,
    ExportJob,
    LedgerPosting,
    LedgerTransaction,
    Payee,
    Subcategory,
    Tag,
)
from pft.tests.helpers import personal_budget_file, rows

User = get_user_model()

TX_URL = "/api/v1/finance/transactions/"
SUB_URL = "/api/v1/finance/subcategories/"
TAG_URL = "/api/v1/finance/tags/"
CAT_URL = "/api/v1/finance/categories/"
REPORT_URL = "/api/v1/finance/reports/run/"


class LedgerFixtureMixin:
    """A user with a realistic little ledger: two accounts, a parent category
    per kind with subcategories, and helpers that post through the API."""

    def setUp(self):
        self.user = User.objects.create_user(
            email="dims@example.com", username="dims@example.com", password="x" * 12
        )
        self.client.force_authenticate(user=self.user)
        self.bf = personal_budget_file(self.user)
        self.cash = Account.objects.get(budget_file=self.bf, name="Cash")
        self.hdfc = Account.objects.create(
            budget_file=self.bf,
            name="HDFC Savings",
            type=Account.TYPE_SAVINGS,
            currency_code=self.bf.currency_code,
        )
        self.card = Account.objects.create(
            budget_file=self.bf,
            name="Visa",
            type=Account.TYPE_CREDIT,
            currency_code=self.bf.currency_code,
        )
        # "Transportation" is one of the categories every new file is seeded
        # with (pft/signals.py) - reuse it, as a real user would.
        self.transport = Category.objects.get(
            budget_file=self.bf, name="Transportation"
        )
        self.travel = Category.objects.create(
            budget_file=self.bf, name="Travel", kind=Category.KIND_EXPENSE
        )
        self.food = Category.objects.create(
            budget_file=self.bf, name="Food & Dining", kind=Category.KIND_EXPENSE
        )
        self.salary = Category.objects.create(
            budget_file=self.bf, name="Paycheck", kind=Category.KIND_INCOME
        )
        self.petrol = self._sub(self.transport, "Petrol")
        self.taxi = self._sub(self.transport, "Taxi")
        self.hotels = self._sub(self.travel, "Hotels")
        self.flights = self._sub(self.travel, "Flights")
        self.restaurants = self._sub(self.food, "Restaurants")
        self.groceries = self._sub(self.food, "Groceries")

    def _sub(self, category, name):
        return Subcategory.objects.create(category=category, name=name)

    def post_tx(
        self,
        legs,
        *,
        account=None,
        kind="expense",
        on="2026-05-10",
        tags=None,
        memo="",
        payee=None,
    ):
        """legs: [(category, subcategory_or_None, "amount")] - built the way
        the web app's buildSplitPostings builds them: one account leg for the
        total, one category leg per split."""
        account = account or self.cash
        total = sum(Decimal(amount) for _, _, amount in legs)
        sign = Decimal("1") if kind == "income" else Decimal("-1")
        postings = [{"account": account.id, "amount": str(total * sign)}]
        for category, subcategory, amount in legs:
            postings.append(
                {
                    "category": category.id,
                    "subcategory": subcategory.id if subcategory else None,
                    "amount": str(Decimal(amount) * -sign),
                }
            )
        payload = {
            "budget_file": self.bf.id,
            "transaction_date": on,
            "memo": memo,
            "postings": postings,
            "tags": [tag.id for tag in tags or []],
        }
        if payee is not None:
            payload["payee"] = payee.id
        response = self.client.post(TX_URL, payload, format="json")
        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.data)
        return response.data

    def run_report(self, **payload):
        response = self.client.post(
            REPORT_URL, {"budget_file": self.bf.id, **payload}, format="json"
        )
        self.assertEqual(response.status_code, status.HTTP_200_OK, response.data)
        return response.data


class SubcategoryApiTests(LedgerFixtureMixin, APITestCase):
    def test_create_and_list_subcategories_grouped_by_parent(self):
        response = self.client.post(
            SUB_URL, {"category": self.food.id, "name": "Coffee"}, format="json"
        )
        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.data)
        self.assertEqual(response.data["budget_file"], self.bf.id)
        self.assertEqual(response.data["category_name"], "Food & Dining")
        self.assertEqual(response.data["kind"], "expense")
        self.assertEqual(response.data["transaction_count"], 0)

        listed = rows(self.client.get(SUB_URL, {"category": self.food.id}))
        self.assertEqual(
            sorted(row["name"] for row in listed),
            ["Coffee", "Groceries", "Restaurants"],
        )
        self.assertTrue(all(row["category"] == self.food.id for row in listed))

    def test_category_supports_many_subcategories_and_each_has_one_parent(self):
        self.assertEqual(self.food.subcategories.count(), 2)
        self.assertEqual(self.restaurants.category_id, self.food.id)
        self.assertEqual(self.restaurants.budget_file_id, self.bf.id)

    def test_duplicate_name_under_same_parent_is_rejected_case_insensitively(self):
        response = self.client.post(
            SUB_URL, {"category": self.food.id, "name": "  groceries "}, format="json"
        )
        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("name", response.data)

    def test_same_name_under_different_parents_is_fine(self):
        response = self.client.post(
            SUB_URL, {"category": self.travel.id, "name": "Groceries"}, format="json"
        )
        self.assertEqual(response.status_code, status.HTTP_201_CREATED)

    def test_rename_subcategory(self):
        response = self.client.patch(
            f"{SUB_URL}{self.taxi.id}/", {"name": "Cabs"}, format="json"
        )
        self.assertEqual(response.status_code, status.HTTP_200_OK, response.data)
        self.taxi.refresh_from_db()
        self.assertEqual(self.taxi.name, "Cabs")

    def test_unused_subcategory_can_move_but_used_one_cannot(self):
        response = self.client.patch(
            f"{SUB_URL}{self.taxi.id}/", {"category": self.travel.id}, format="json"
        )
        self.assertEqual(response.status_code, status.HTTP_200_OK, response.data)

        self.post_tx([(self.transport, self.petrol, "40.00")])
        response = self.client.patch(
            f"{SUB_URL}{self.petrol.id}/", {"category": self.travel.id}, format="json"
        )
        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.petrol.refresh_from_db()
        self.assertEqual(self.petrol.category_id, self.transport.id)

    def test_database_refuses_to_reparent_a_used_subcategory(self):
        """Migration 0023's trigger - the backstop behind the serializer."""
        self.post_tx([(self.transport, self.petrol, "40.00")])
        with self.assertRaises(IntegrityError), transaction.atomic():
            Subcategory.objects.filter(pk=self.petrol.pk).update(category=self.travel)

    def test_delete_unused_subcategory(self):
        response = self.client.delete(f"{SUB_URL}{self.flights.id}/")
        self.assertEqual(response.status_code, status.HTTP_204_NO_CONTENT)
        self.assertFalse(Subcategory.objects.filter(pk=self.flights.pk).exists())

    def test_delete_used_subcategory_is_refused_with_a_count(self):
        self.post_tx([(self.transport, self.petrol, "40.00")])
        self.post_tx([(self.transport, self.petrol, "35.00")])
        response = self.client.delete(f"{SUB_URL}{self.petrol.id}/")
        self.assertEqual(response.status_code, status.HTTP_409_CONFLICT)
        self.assertEqual(response.data["transaction_count"], 2)
        self.assertEqual(response.data["code"], "subcategory_in_use")
        self.assertTrue(Subcategory.objects.filter(pk=self.petrol.pk).exists())

    def test_delete_used_subcategory_with_reassignment(self):
        tx = self.post_tx([(self.transport, self.petrol, "40.00")])
        response = self.client.delete(
            f"{SUB_URL}{self.petrol.id}/?reassign_to={self.taxi.id}"
        )
        self.assertEqual(response.status_code, status.HTTP_200_OK, response.data)
        leg = LedgerPosting.objects.get(transaction_id=tx["id"], category__isnull=False)
        self.assertEqual(leg.subcategory_id, self.taxi.id)
        self.assertEqual(leg.category_id, self.transport.id)
        self.assertEqual(leg.amount, Decimal("40.00"))

    def test_reassignment_target_must_share_the_parent(self):
        self.post_tx([(self.transport, self.petrol, "40.00")])
        response = self.client.delete(
            f"{SUB_URL}{self.petrol.id}/?reassign_to={self.hotels.id}"
        )
        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)

    def test_delete_used_subcategory_by_detaching_keeps_the_parent(self):
        tx = self.post_tx([(self.transport, self.petrol, "40.00")])
        response = self.client.delete(f"{SUB_URL}{self.petrol.id}/?detach=true")
        self.assertEqual(response.status_code, status.HTTP_200_OK, response.data)
        leg = LedgerPosting.objects.get(transaction_id=tx["id"], category__isnull=False)
        self.assertIsNone(leg.subcategory_id)
        self.assertEqual(leg.category_id, self.transport.id)
        self.assertTrue(LedgerTransaction.objects.get(pk=tx["id"]).is_balanced)


class CategoryDeletionTests(LedgerFixtureMixin, APITestCase):
    def test_used_category_delete_is_refused_instead_of_deleting_postings(self):
        tx = self.post_tx([(self.travel, self.hotels, "200.00")])
        response = self.client.delete(f"{CAT_URL}{self.travel.id}/")
        self.assertEqual(response.status_code, status.HTTP_409_CONFLICT)
        self.assertEqual(response.data["transaction_count"], 1)
        self.assertEqual(
            LedgerPosting.objects.filter(transaction_id=tx["id"]).count(), 2
        )

    def test_unused_category_deletes_with_its_subcategories(self):
        response = self.client.delete(f"{CAT_URL}{self.travel.id}/")
        self.assertEqual(response.status_code, status.HTTP_204_NO_CONTENT)
        self.assertFalse(
            Subcategory.objects.filter(category_id=self.travel.id).exists()
        )

    def test_reassign_moves_postings_and_merges_envelopes(self):
        from pft.models import BudgetMonth

        tx = self.post_tx([(self.travel, self.hotels, "200.00")])
        month = BudgetMonth.objects.create(budget_file=self.bf, year=2026, month=5)
        EnvelopeAssignment.objects.create(
            budget_month=month, category=self.travel, assigned_amount=Decimal("100")
        )
        EnvelopeAssignment.objects.create(
            budget_month=month, category=self.food, assigned_amount=Decimal("50")
        )
        response = self.client.delete(
            f"{CAT_URL}{self.travel.id}/?reassign_to={self.food.id}"
        )
        self.assertEqual(response.status_code, status.HTTP_200_OK, response.data)
        self.assertEqual(response.data["reassigned_postings"], 1)
        leg = LedgerPosting.objects.get(transaction_id=tx["id"], category__isnull=False)
        self.assertEqual(leg.category_id, self.food.id)
        self.assertIsNone(leg.subcategory_id)
        self.assertEqual(
            EnvelopeAssignment.objects.get(
                budget_month=month, category=self.food
            ).assigned_amount,
            Decimal("150.00"),
        )
        self.assertFalse(Category.objects.filter(pk=self.travel.pk).exists())

    def test_reassign_target_must_be_the_same_kind(self):
        self.post_tx([(self.travel, None, "200.00")])
        response = self.client.delete(
            f"{CAT_URL}{self.travel.id}/?reassign_to={self.salary.id}"
        )
        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)

    def test_category_list_reports_usage(self):
        self.post_tx([(self.travel, self.hotels, "200.00")])
        self.post_tx(
            [(self.travel, self.flights, "300.00"), (self.food, None, "20.00")]
        )
        listed = {
            row["id"]: row["transaction_count"]
            for row in rows(self.client.get(CAT_URL, {"page_size": 500}))
        }
        self.assertEqual(listed[self.travel.id], 2)
        self.assertEqual(listed[self.food.id], 1)


class PostingSubcategoryTests(LedgerFixtureMixin, APITestCase):
    def test_assign_subcategory_to_a_transaction(self):
        tx = self.post_tx([(self.transport, self.petrol, "40.00")])
        legs = {line["category"]: line for line in tx["posting_lines"]}
        self.assertEqual(legs[self.transport.id]["subcategory"], self.petrol.id)
        self.assertEqual(legs[self.transport.id]["subcategory_name"], "Petrol")

    def test_subcategory_is_optional(self):
        tx = self.post_tx([(self.transport, None, "40.00")])
        leg = next(line for line in tx["posting_lines"] if line["category"])
        self.assertIsNone(leg["subcategory"])

    def test_subcategory_must_belong_to_the_postings_category(self):
        response = self.client.post(
            TX_URL,
            {
                "budget_file": self.bf.id,
                "transaction_date": "2026-05-10",
                "postings": [
                    {"account": self.cash.id, "amount": "-40.00"},
                    {
                        "category": self.food.id,
                        "subcategory": self.petrol.id,
                        "amount": "40.00",
                    },
                ],
            },
            format="json",
        )
        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)

    def test_subcategory_cannot_sit_on_an_account_leg(self):
        response = self.client.post(
            TX_URL,
            {
                "budget_file": self.bf.id,
                "transaction_date": "2026-05-10",
                "postings": [
                    {
                        "account": self.cash.id,
                        "subcategory": self.petrol.id,
                        "amount": "-40.00",
                    },
                    {"category": self.transport.id, "amount": "40.00"},
                ],
            },
            format="json",
        )
        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)

    def test_database_enforces_subcategory_parent(self):
        tx = LedgerTransaction.objects.create(
            budget_file=self.bf, transaction_date=date(2026, 5, 1)
        )
        with self.assertRaises(IntegrityError), transaction.atomic():
            LedgerPosting.objects.create(
                transaction=tx,
                category=self.food,
                subcategory=self.petrol,
                amount=Decimal("1.00"),
            )
        with self.assertRaises(IntegrityError), transaction.atomic():
            LedgerPosting.objects.create(
                transaction=tx,
                account=self.cash,
                subcategory=self.petrol,
                amount=Decimal("1.00"),
            )

    def test_split_transaction_keeps_a_subcategory_per_leg(self):
        tx = self.post_tx(
            [
                (self.food, self.groceries, "60.00"),
                (self.food, self.restaurants, "25.00"),
                (self.transport, None, "15.00"),
            ],
            account=self.hdfc,
        )
        lines = tx["posting_lines"]
        self.assertEqual(len(lines), 4)
        self.assertEqual(sum(Decimal(line["amount"]) for line in lines), Decimal("0"))
        account_legs = [line for line in lines if line["account"]]
        self.assertEqual(len(account_legs), 1)
        self.assertEqual(account_legs[0]["account"], self.hdfc.id)
        self.assertEqual(Decimal(account_legs[0]["amount"]), Decimal("-100.00"))
        self.assertEqual(
            sorted(
                line.get("subcategory_name", "")
                for line in lines
                if line["category"] is not None
            ),
            ["", "Groceries", "Restaurants"],
        )

    def test_edit_preserves_and_changes_subcategory(self):
        tx = self.post_tx([(self.transport, self.petrol, "40.00")], tags=[])
        response = self.client.put(
            f"{TX_URL}{tx['id']}/",
            {
                "budget_file": self.bf.id,
                "transaction_date": "2026-05-11",
                "postings": [
                    {"account": self.hdfc.id, "amount": "-40.00"},
                    {
                        "category": self.transport.id,
                        "subcategory": self.taxi.id,
                        "amount": "40.00",
                    },
                ],
            },
            format="json",
        )
        self.assertEqual(response.status_code, status.HTTP_200_OK, response.data)
        leg = next(line for line in response.data["posting_lines"] if line["category"])
        self.assertEqual(leg["subcategory"], self.taxi.id)

    def test_existing_transactions_without_subcategories_keep_working(self):
        """Backward compatibility: a posting written the pre-subcategory way
        (direct ORM, no subcategory key at all) reads back and reports fine."""
        tx = LedgerTransaction.objects.create(
            budget_file=self.bf, transaction_date=date(2026, 5, 3), memo="legacy"
        )
        LedgerPosting.objects.create(
            transaction=tx, account=self.cash, amount=Decimal("-12.00")
        )
        LedgerPosting.objects.create(
            transaction=tx, category=self.food, amount=Decimal("12.00")
        )
        listed = rows(self.client.get(TX_URL, {"search": "legacy"}))
        self.assertEqual(len(listed), 1)
        leg = next(line for line in listed[0]["posting_lines"] if line["category"])
        self.assertIsNone(leg["subcategory"])
        self.assertEqual(listed[0]["tags"], [])

        cash_flow = self.run_report(
            report_type="cash_flow", start_date="2026-05-01", end_date="2026-05-31"
        )
        self.assertEqual(Decimal(cash_flow["expenses"]), Decimal("12.00"))
        breakdown = self.run_report(
            report_type="category_breakdown",
            start_date="2026-05-01",
            end_date="2026-05-31",
        )
        food = next(
            c for c in breakdown["categories"] if c["category"] == "Food & Dining"
        )
        self.assertEqual(food["subcategories"][0]["subcategory"], None)
        self.assertEqual(Decimal(food["amount"]), Decimal("12.00"))

    def test_payee_suggestion_includes_the_usual_subcategory(self):
        payee = Payee.objects.create(budget_file=self.bf, name="Shell")
        self.post_tx([(self.transport, self.petrol, "40.00")], payee=payee)
        self.post_tx([(self.transport, self.petrol, "42.00")], payee=payee)
        self.post_tx([(self.transport, self.taxi, "9.00")], payee=payee)
        response = self.client.get(
            f"/api/v1/finance/payees/{payee.id}/suggested-category/"
        )
        self.assertEqual(response.data["category"], self.transport.id)
        self.assertEqual(response.data["subcategory"], self.petrol.id)
        self.assertEqual(response.data["subcategory_name"], "Petrol")

    def test_export_includes_the_subcategory(self):
        self.post_tx([(self.transport, self.petrol, "40.00")])
        job = ExportJob.objects.create(
            budget_file=self.bf, format=ExportJob.FORMAT_JSON, filters={}
        )
        run_export_job(job)
        job.refresh_from_db()
        self.assertEqual(job.status, ExportJob.STATUS_COMPLETED, job.error_message)
        self.assertIn('"subcategory": "Petrol"', job.content_text)


class TagTests(LedgerFixtureMixin, APITestCase):
    def test_create_list_and_search_tags(self):
        for name in ("Goa Trip 2026", "Office Expenses", "Medical Expenses"):
            response = self.client.post(
                TAG_URL, {"budget_file": self.bf.id, "name": name}, format="json"
            )
            self.assertEqual(response.status_code, status.HTTP_201_CREATED)
        found = rows(self.client.get(TAG_URL, {"search": "expenses"}))
        self.assertEqual(
            sorted(row["name"] for row in found),
            ["Medical Expenses", "Office Expenses"],
        )

    def test_duplicate_tag_names_are_rejected_case_insensitively(self):
        Tag.objects.create(budget_file=self.bf, name="Goa Trip 2026")
        response = self.client.post(
            TAG_URL, {"budget_file": self.bf.id, "name": "goa trip 2026"}, format="json"
        )
        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)

    def test_rename_tag(self):
        tag = Tag.objects.create(budget_file=self.bf, name="Goa")
        response = self.client.patch(
            f"{TAG_URL}{tag.id}/", {"name": "Goa Trip 2026"}, format="json"
        )
        self.assertEqual(response.status_code, status.HTTP_200_OK, response.data)
        self.assertEqual(response.data["name"], "Goa Trip 2026")

    def test_assign_multiple_tags_and_remove_them(self):
        goa = Tag.objects.create(budget_file=self.bf, name="Goa Trip 2026")
        family = Tag.objects.create(budget_file=self.bf, name="Family Vacation")
        tx = self.post_tx([(self.travel, self.hotels, "300.00")], tags=[goa, family])
        self.assertEqual(sorted(tx["tags"]), sorted([goa.id, family.id]))
        self.assertEqual(
            sorted(t["name"] for t in tx["tag_details"]),
            ["Family Vacation", "Goa Trip 2026"],
        )

        response = self.client.patch(
            f"{TX_URL}{tx['id']}/", {"tags": [goa.id]}, format="json"
        )
        self.assertEqual(response.status_code, status.HTTP_200_OK, response.data)
        self.assertEqual(response.data["tags"], [goa.id])

        response = self.client.patch(
            f"{TX_URL}{tx['id']}/", {"tags": []}, format="json"
        )
        self.assertEqual(response.data["tags"], [])
        # Removing a label never touches the money.
        self.assertTrue(LedgerTransaction.objects.get(pk=tx["id"]).is_balanced)

    def test_editing_postings_without_sending_tags_preserves_them(self):
        goa = Tag.objects.create(budget_file=self.bf, name="Goa Trip 2026")
        tx = self.post_tx([(self.travel, self.hotels, "300.00")], tags=[goa])
        response = self.client.put(
            f"{TX_URL}{tx['id']}/",
            {
                "budget_file": self.bf.id,
                "transaction_date": "2026-05-10",
                "postings": [
                    {"account": self.cash.id, "amount": "-310.00"},
                    {"category": self.travel.id, "amount": "310.00"},
                ],
            },
            format="json",
        )
        self.assertEqual(response.status_code, status.HTTP_200_OK, response.data)
        self.assertEqual(response.data["tags"], [goa.id])

    def test_deleting_a_tag_only_removes_the_label(self):
        goa = Tag.objects.create(budget_file=self.bf, name="Goa Trip 2026")
        tx = self.post_tx([(self.travel, self.hotels, "300.00")], tags=[goa])
        listed = rows(self.client.get(TAG_URL))
        self.assertEqual(listed[0]["transaction_count"], 1)
        response = self.client.delete(f"{TAG_URL}{goa.id}/")
        self.assertEqual(response.status_code, status.HTTP_204_NO_CONTENT)
        self.assertEqual(
            LedgerPosting.objects.filter(transaction_id=tx["id"]).count(), 2
        )

    def test_tags_span_categories(self):
        goa = Tag.objects.create(budget_file=self.bf, name="Goa Trip 2026")
        self.post_tx([(self.transport, self.petrol, "40.00")], tags=[goa])
        self.post_tx([(self.travel, self.hotels, "300.00")], tags=[goa])
        self.post_tx([(self.food, self.restaurants, "35.00")], tags=[goa])
        self.post_tx([(self.food, self.groceries, "999.00")])  # untagged
        listed = rows(self.client.get(TX_URL, {"tags": goa.id}))
        self.assertEqual(len(listed), 3)


class AccountSelectionTests(LedgerFixtureMixin, APITestCase):
    def balances(self):
        response = self.client.get(
            f"/api/v1/finance/budget-files/{self.bf.id}/balances/"
        )
        return {
            row["name"]: Decimal(row["balance"]) for row in response.data["accounts"]
        }

    def test_expense_debits_the_selected_account_only(self):
        tx = self.post_tx([(self.transport, self.petrol, "40.00")], account=self.hdfc)
        account_leg = next(line for line in tx["posting_lines"] if line["account"])
        self.assertEqual(account_leg["account"], self.hdfc.id)
        self.assertEqual(account_leg["account_name"], "HDFC Savings")
        self.assertEqual(account_leg["account_type"], "savings")
        self.assertEqual(account_leg["account_currency_code"], self.bf.currency_code)
        balances = self.balances()
        self.assertEqual(balances["HDFC Savings"], Decimal("-40.00"))
        self.assertEqual(balances["Cash"], Decimal("0.00"))

    def test_income_credits_the_selected_account(self):
        self.post_tx([(self.salary, None, "5000.00")], account=self.hdfc, kind="income")
        self.assertEqual(self.balances()["HDFC Savings"], Decimal("5000.00"))

    def test_credit_card_expense_grows_the_debt(self):
        self.post_tx([(self.food, self.restaurants, "80.00")], account=self.card)
        self.assertEqual(self.balances()["Visa"], Decimal("-80.00"))

    def test_changing_the_account_on_edit_moves_the_money(self):
        tx = self.post_tx([(self.food, None, "20.00")], account=self.cash)
        self.client.put(
            f"{TX_URL}{tx['id']}/",
            {
                "budget_file": self.bf.id,
                "transaction_date": "2026-05-10",
                "postings": [
                    {"account": self.hdfc.id, "amount": "-20.00"},
                    {"category": self.food.id, "amount": "20.00"},
                ],
            },
            format="json",
        )
        balances = self.balances()
        self.assertEqual(balances["Cash"], Decimal("0.00"))
        self.assertEqual(balances["HDFC Savings"], Decimal("-20.00"))

    def test_unbalanced_postings_are_still_rejected(self):
        response = self.client.post(
            TX_URL,
            {
                "budget_file": self.bf.id,
                "transaction_date": "2026-05-10",
                "postings": [
                    {"account": self.hdfc.id, "amount": "-40.00"},
                    {
                        "category": self.transport.id,
                        "subcategory": self.petrol.id,
                        "amount": "39.00",
                    },
                ],
            },
            format="json",
        )
        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)

    def test_transfers_are_unchanged(self):
        response = self.client.post(
            TX_URL,
            {
                "budget_file": self.bf.id,
                "transaction_date": "2026-05-10",
                "postings": [
                    {"account": self.hdfc.id, "amount": "-100.00"},
                    {"account": self.cash.id, "amount": "100.00"},
                ],
            },
            format="json",
        )
        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.data)
        balances = self.balances()
        self.assertEqual(balances["Cash"], Decimal("100.00"))
        self.assertEqual(balances["HDFC Savings"], Decimal("-100.00"))


class TransactionListFilterTests(LedgerFixtureMixin, APITestCase):
    def setUp(self):
        super().setUp()
        self.goa = Tag.objects.create(budget_file=self.bf, name="Goa Trip 2026")
        self.work = Tag.objects.create(budget_file=self.bf, name="Office Expenses")
        self.t_petrol = self.post_tx(
            [(self.transport, self.petrol, "40.00")],
            account=self.hdfc,
            tags=[self.goa],
            on="2026-05-01",
        )
        self.t_hotel = self.post_tx(
            [(self.travel, self.hotels, "300.00")],
            account=self.hdfc,
            tags=[self.goa, self.work],
            on="2026-05-02",
        )
        self.t_split = self.post_tx(
            [
                (self.food, self.groceries, "60.00"),
                (self.food, self.restaurants, "40.00"),
            ],
            account=self.cash,
            on="2026-06-01",
        )

    def ids(self, **params):
        return sorted(row["id"] for row in rows(self.client.get(TX_URL, params)))

    def test_filter_by_account(self):
        self.assertEqual(
            self.ids(account=self.hdfc.id),
            sorted([self.t_petrol["id"], self.t_hotel["id"]]),
        )
        self.assertEqual(self.ids(account=self.cash.id), [self.t_split["id"]])

    def test_filter_by_category_and_subcategory(self):
        self.assertEqual(self.ids(category=self.food.id), [self.t_split["id"]])
        self.assertEqual(self.ids(subcategory=self.hotels.id), [self.t_hotel["id"]])
        self.assertEqual(
            self.ids(subcategory=f"{self.petrol.id},{self.hotels.id}"),
            sorted([self.t_petrol["id"], self.t_hotel["id"]]),
        )

    def test_filter_by_tags_any_and_all(self):
        self.assertEqual(
            self.ids(tags=f"{self.goa.id},{self.work.id}"),
            sorted([self.t_petrol["id"], self.t_hotel["id"]]),
        )
        self.assertEqual(
            self.ids(tags=f"{self.goa.id},{self.work.id}", tags_match="all"),
            [self.t_hotel["id"]],
        )

    def test_filter_by_date_range(self):
        self.assertEqual(
            self.ids(start_date="2026-05-02", end_date="2026-05-31"),
            [self.t_hotel["id"]],
        )

    def test_filters_combine(self):
        self.assertEqual(
            self.ids(account=self.hdfc.id, tags=self.goa.id, category=self.travel.id),
            [self.t_hotel["id"]],
        )

    def test_filters_do_not_inflate_split_amounts(self):
        """A split with two Food legs must still list at its real total, with
        every filter that touches postings - the join-based `type` filter used
        to double it."""
        for params in (
            {"category": self.food.id},
            {"type": "expense"},
            {"subcategory": f"{self.groceries.id},{self.restaurants.id}"},
            {"account": self.cash.id, "type": "expense"},
        ):
            with self.subTest(params=params):
                response = self.client.get(TX_URL, {**params, "ordering": "-amount"})
                split = next(
                    row for row in rows(response) if row["id"] == self.t_split["id"]
                )
                legs = [line for line in split["posting_lines"] if line["category"]]
                self.assertEqual(
                    sum(Decimal(line["amount"]) for line in legs), Decimal("100.00")
                )
                self.assertEqual(response.data["count"], len(rows(response)))

    def test_filters_work_with_pagination_and_ordering(self):
        response = self.client.get(
            TX_URL, {"account": self.hdfc.id, "page_size": 1, "ordering": "-amount"}
        )
        self.assertEqual(response.data["count"], 2)
        self.assertEqual(rows(response)[0]["id"], self.t_hotel["id"])
        self.assertIsNotNone(response.data["next"])

    def test_garbage_filter_is_a_400(self):
        response = self.client.get(TX_URL, {"account": "abc"})
        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)


class DimensionReportTests(LedgerFixtureMixin, APITestCase):
    """The Goa trip from the feature brief, plus enough noise to prove the
    filters exclude what they should."""

    def setUp(self):
        super().setUp()
        self.goa = Tag.objects.create(budget_file=self.bf, name="Goa Trip 2026")
        self.family = Tag.objects.create(budget_file=self.bf, name="Family Vacation")
        self.shopping = Category.objects.create(
            budget_file=self.bf, name="Shopping", kind=Category.KIND_EXPENSE
        )
        self.clothing = self._sub(self.shopping, "Clothing")
        self.post_tx(
            [(self.transport, self.petrol, "4000.00")],
            account=self.hdfc,
            tags=[self.goa],
            on="2026-05-01",
        )
        self.post_tx(
            [(self.travel, self.hotels, "9000.00")],
            account=self.hdfc,
            # Two selected tags on one transaction: must be counted once.
            tags=[self.goa, self.family],
            on="2026-05-02",
        )
        self.post_tx(
            [(self.food, self.restaurants, "3500.00")],
            account=self.card,
            tags=[self.goa],
            on="2026-05-03",
        )
        self.post_tx(
            [(self.shopping, self.clothing, "2000.00")],
            account=self.hdfc,
            tags=[self.goa],
            on="2026-05-04",
        )
        # Untagged noise and income, same month.
        self.post_tx([(self.food, self.groceries, "500.00")], on="2026-05-05")
        self.post_tx(
            [(self.salary, None, "50000.00")],
            account=self.hdfc,
            kind="income",
            on="2026-05-06",
        )
        # Tagged, but outside the date range.
        self.post_tx(
            [(self.food, self.restaurants, "777.00")], tags=[self.goa], on="2026-07-01"
        )

    def range(self):
        return {"start_date": "2026-05-01", "end_date": "2026-05-31"}

    def test_tag_report_total_and_category_breakdown(self):
        result = self.run_report(
            report_type="tag_spending", tag_ids=[self.goa.id], **self.range()
        )
        self.assertEqual(Decimal(result["total"]), Decimal("18500.00"))
        self.assertEqual(result["transaction_count"], 4)
        breakdown = {c["category"]: Decimal(c["amount"]) for c in result["categories"]}
        self.assertEqual(
            breakdown,
            {
                "Travel": Decimal("9000.00"),
                "Transportation": Decimal("4000.00"),
                "Food & Dining": Decimal("3500.00"),
                "Shopping": Decimal("2000.00"),
            },
        )
        travel = next(c for c in result["categories"] if c["category"] == "Travel")
        self.assertEqual(travel["subcategories"][0]["subcategory"], "Hotels")
        self.assertEqual(travel["percent"], 48.6)
        self.assertEqual(len(result["transactions"]), 4)
        self.assertEqual(Decimal(result["overlap_amount"]), Decimal("0.00"))

    def test_multi_tag_report_never_double_counts(self):
        result = self.run_report(
            report_type="tag_spending",
            tag_ids=[self.goa.id, self.family.id],
            **self.range(),
        )
        # Union: the hotel carries both tags and is counted once.
        self.assertEqual(Decimal(result["total"]), Decimal("18500.00"))
        self.assertEqual(result["transaction_count"], 4)
        per_tag = {row["tag"]: row for row in result["tags"]}
        self.assertEqual(
            Decimal(per_tag["Goa Trip 2026"]["amount"]), Decimal("18500.00")
        )
        self.assertEqual(
            Decimal(per_tag["Family Vacation"]["amount"]), Decimal("9000.00")
        )
        self.assertEqual(per_tag["Family Vacation"]["transaction_count"], 1)
        # The per-tag rows over-count by exactly the shared hotel stay.
        self.assertEqual(Decimal(result["overlap_amount"]), Decimal("9000.00"))

    def test_tag_report_all_match(self):
        result = self.run_report(
            report_type="tag_spending",
            tag_ids=[self.goa.id, self.family.id],
            tags_match="all",
            **self.range(),
        )
        self.assertEqual(Decimal(result["total"]), Decimal("9000.00"))

    def test_tag_report_respects_dates_and_account(self):
        result = self.run_report(
            report_type="tag_spending",
            tag_ids=[self.goa.id],
            account_ids=[self.hdfc.id],
            **self.range(),
        )
        self.assertEqual(Decimal(result["total"]), Decimal("15000.00"))
        everything = self.run_report(
            report_type="tag_spending",
            tag_ids=[self.goa.id],
            start_date="2026-01-01",
            end_date="2026-12-31",
        )
        self.assertEqual(Decimal(everything["total"]), Decimal("19277.00"))

    def test_tag_comparison_without_selection_lists_every_tag(self):
        result = self.run_report(report_type="tag_spending", **self.range())
        self.assertEqual(
            {row["tag"] for row in result["tags"]}, {"Goa Trip 2026", "Family Vacation"}
        )
        self.assertEqual(Decimal(result["total"]), Decimal("18500.00"))

    def test_category_breakdown_with_subcategory_drilldown(self):
        result = self.run_report(report_type="category_breakdown", **self.range())
        self.assertEqual(Decimal(result["total"]), Decimal("19000.00"))
        food = next(c for c in result["categories"] if c["category"] == "Food & Dining")
        self.assertEqual(Decimal(food["amount"]), Decimal("4000.00"))
        self.assertEqual(food["transaction_count"], 2)
        subs = {s["subcategory"]: s for s in food["subcategories"]}
        self.assertEqual(Decimal(subs["Restaurants"]["amount"]), Decimal("3500.00"))
        self.assertEqual(Decimal(subs["Groceries"]["amount"]), Decimal("500.00"))
        self.assertEqual(subs["Restaurants"]["percent_of_category"], 87.5)
        # Income is excluded from an expense breakdown by default.
        self.assertNotIn("Paycheck", {c["category"] for c in result["categories"]})

    def test_category_breakdown_income(self):
        result = self.run_report(
            report_type="category_breakdown", kind="income", **self.range()
        )
        self.assertEqual(Decimal(result["total"]), Decimal("50000.00"))

    def test_category_breakdown_filters_combine(self):
        result = self.run_report(
            report_type="category_breakdown",
            category_ids=[self.food.id],
            subcategory_ids=[self.restaurants.id],
            account_ids=[self.card.id],
            tag_ids=[self.goa.id],
            **self.range(),
        )
        self.assertEqual(Decimal(result["total"]), Decimal("3500.00"))
        self.assertEqual(
            [c["category"] for c in result["categories"]], ["Food & Dining"]
        )

    def test_split_legs_are_filtered_by_category_not_whole_transactions(self):
        self.post_tx(
            [
                (self.food, self.groceries, "30.00"),
                (self.travel, self.flights, "70.00"),
            ],
            on="2026-05-20",
        )
        result = self.run_report(
            report_type="category_breakdown",
            category_ids=[self.travel.id],
            **self.range(),
        )
        self.assertEqual(Decimal(result["total"]), Decimal("9070.00"))

    def test_account_summary(self):
        result = self.run_report(report_type="account_summary", **self.range())
        accounts = {row["name"]: row for row in result["accounts"]}
        hdfc = accounts["HDFC Savings"]
        self.assertEqual(Decimal(hdfc["expenses"]), Decimal("15000.00"))
        self.assertEqual(Decimal(hdfc["income"]), Decimal("50000.00"))
        self.assertEqual(Decimal(hdfc["closing_balance"]), Decimal("35000.00"))
        self.assertEqual(Decimal(hdfc["opening_balance"]), Decimal("0.00"))
        self.assertEqual(hdfc["transaction_count"], 4)
        self.assertEqual(Decimal(accounts["Visa"]["expenses"]), Decimal("3500.00"))
        self.assertEqual(hdfc["trend"][0]["month"], 5)

    def test_account_summary_filtered_by_account_and_tag(self):
        result = self.run_report(
            report_type="account_summary",
            account_ids=[self.hdfc.id],
            tag_ids=[self.goa.id],
            **self.range(),
        )
        self.assertEqual([row["name"] for row in result["accounts"]], ["HDFC Savings"])
        self.assertEqual(
            Decimal(result["accounts"][0]["expenses"]), Decimal("15000.00")
        )
        # Balances are never filtered: a balance by tag is not a balance.
        self.assertEqual(
            Decimal(result["accounts"][0]["closing_balance"]), Decimal("35000.00")
        )

    def test_account_summary_counts_transfers_separately(self):
        self.client.post(
            TX_URL,
            {
                "budget_file": self.bf.id,
                "transaction_date": "2026-05-15",
                "postings": [
                    {"account": self.hdfc.id, "amount": "-1000.00"},
                    {"account": self.card.id, "amount": "1000.00"},
                ],
            },
            format="json",
        )
        result = self.run_report(report_type="account_summary", **self.range())
        accounts = {row["name"]: row for row in result["accounts"]}
        self.assertEqual(
            Decimal(accounts["HDFC Savings"]["transfers_out"]), Decimal("1000.00")
        )
        self.assertEqual(Decimal(accounts["Visa"]["transfers_in"]), Decimal("1000.00"))
        self.assertEqual(
            Decimal(accounts["HDFC Savings"]["expenses"]), Decimal("15000.00")
        )

    def test_existing_reports_accept_the_new_filters(self):
        cash_flow = self.run_report(
            report_type="cash_flow", account_ids=[self.card.id], **self.range()
        )
        self.assertEqual(Decimal(cash_flow["expenses"]), Decimal("3500.00"))
        custom = self.run_report(
            report_type="custom", tag_ids=[self.goa.id], **self.range()
        )
        self.assertEqual(
            sum(Decimal(row["amount"]) for row in custom["rows"]), Decimal("18500.00")
        )

    def test_unfiltered_existing_reports_are_unchanged(self):
        cash_flow = self.run_report(report_type="cash_flow", **self.range())
        self.assertEqual(Decimal(cash_flow["expenses"]), Decimal("19000.00"))
        self.assertEqual(Decimal(cash_flow["income"]), Decimal("50000.00"))

    def test_bad_filters_are_400s(self):
        for payload in (
            {"report_type": "category_breakdown", "kind": "both"},
            {"report_type": "tag_spending", "tag_ids": ["x"]},
            {"report_type": "tag_spending", "tags_match": "some"},
            {
                "report_type": "category_breakdown",
                "start_date": "2026-06-01",
                "end_date": "2026-05-01",
            },
        ):
            with self.subTest(payload=payload):
                response = self.client.post(
                    REPORT_URL, {"budget_file": self.bf.id, **payload}, format="json"
                )
                self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)

    def test_saved_reports_of_the_new_types_run(self):
        response = self.client.post(
            "/api/v1/finance/reports/",
            {
                "budget_file": self.bf.id,
                "name": "Goa trip",
                "report_type": "tag_spending",
                "definition": {"tag_ids": [self.goa.id], **self.range()},
            },
            format="json",
        )
        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.data)
        result = self.client.post(f"/api/v1/finance/reports/{response.data['id']}/run/")
        self.assertEqual(result.status_code, status.HTTP_200_OK)
        self.assertEqual(Decimal(result.data["total"]), Decimal("18500.00"))


class ScheduledTemplateDimensionTests(LedgerFixtureMixin, APITestCase):
    def test_template_carries_subcategory_and_tags(self):
        from pft.finance_services import materialize_scheduled_transaction
        from pft.models import ScheduledTransaction

        netflix = Tag.objects.create(budget_file=self.bf, name="Subscriptions")
        schedule = ScheduledTransaction.objects.create(
            budget_file=self.bf,
            name="Fuel card",
            start_date=date(2026, 5, 1),
            next_run_date=date(2026, 5, 1),
            transaction_template={
                "tag_ids": [netflix.id],
                "postings": [
                    {"account_id": self.hdfc.id, "amount": "-50.00"},
                    {
                        "category_id": self.transport.id,
                        "subcategory_id": self.petrol.id,
                        "amount": "50.00",
                    },
                ],
            },
        )
        tx = materialize_scheduled_transaction(schedule)
        leg = tx.postings.get(category__isnull=False)
        self.assertEqual(leg.subcategory_id, self.petrol.id)
        self.assertEqual(list(tx.tags.values_list("id", flat=True)), [netflix.id])

    def test_template_subcategory_must_match_category(self):
        from pft.finance_services import materialize_scheduled_transaction
        from pft.models import ScheduledTransaction

        schedule = ScheduledTransaction.objects.create(
            budget_file=self.bf,
            name="Broken",
            start_date=date(2026, 5, 1),
            next_run_date=date(2026, 5, 1),
            transaction_template={
                "postings": [
                    {"account_id": self.hdfc.id, "amount": "-50.00"},
                    {
                        "category_id": self.food.id,
                        "subcategory_id": self.petrol.id,
                        "amount": "50.00",
                    },
                ],
            },
        )
        with self.assertRaises(ValueError):
            materialize_scheduled_transaction(schedule)
