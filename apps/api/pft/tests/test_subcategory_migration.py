"""Migrations 0022-0023, run against an existing ledger rather than an empty one.

The upgrade has to leave every existing transaction, posting, category, tag
and balance exactly as it found it - subcategories are additive, every
pre-existing posting simply has none - and it has to reverse cleanly.
"""

from decimal import Decimal

from django.db import IntegrityError, connection, transaction
from django.db.migrations.executor import MigrationExecutor
from django.test import TransactionTestCase


class SubcategoryMigrationTests(TransactionTestCase):
    BEFORE = "0021_budgetfile_drop_user_column"

    def _migrate(self, target):
        executor = MigrationExecutor(connection)
        executor.loader.build_graph()
        executor.migrate([("pft", target)])
        executor.loader.build_graph()
        return executor.loader.project_state([("pft", target)]).apps

    @staticmethod
    def _latest_migration():
        loader = MigrationExecutor(connection).loader
        loader.build_graph()
        (leaf,) = [node for node in loader.graph.leaf_nodes() if node[0] == "pft"]
        return leaf[1]

    def tearDown(self):
        self._migrate(self._latest_migration())

    def _seed_existing_ledger(self, apps):
        Organization = apps.get_model("pft", "Organization")
        BudgetFile = apps.get_model("pft", "BudgetFile")
        Account = apps.get_model("pft", "Account")
        Category = apps.get_model("pft", "Category")
        Tag = apps.get_model("pft", "Tag")
        LedgerTransaction = apps.get_model("pft", "LedgerTransaction")
        LedgerPosting = apps.get_model("pft", "LedgerPosting")

        org = Organization.objects.create(name="Household")
        budget_file = BudgetFile.objects.create(organization=org, name="Books")
        account = Account.objects.create(
            budget_file=budget_file, name="Checking", currency_code="USD"
        )
        category = Category.objects.create(
            budget_file=budget_file, name="Food", kind="expense"
        )
        tag = Tag.objects.create(budget_file=budget_file, name="Holiday")
        with transaction.atomic():
            tx = LedgerTransaction.objects.create(
                budget_file=budget_file, transaction_date="2026-01-15", memo="Dinner"
            )
            LedgerPosting.objects.create(
                transaction=tx, account=account, amount=Decimal("-42.50")
            )
            LedgerPosting.objects.create(
                transaction=tx, category=category, amount=Decimal("42.50")
            )
        apps.get_model("pft", "LedgerTransactionTag").objects.create(
            transaction=tx, tag=tag
        )
        return tx.id

    def test_upgrade_keeps_history_and_adds_an_empty_subcategory(self):
        old = self._migrate(self.BEFORE)
        tx_id = self._seed_existing_ledger(old)

        new = self._migrate(self._latest_migration())
        LedgerPosting = new.get_model("pft", "LedgerPosting")
        LedgerTransaction = new.get_model("pft", "LedgerTransaction")
        Subcategory = new.get_model("pft", "Subcategory")

        postings = list(LedgerPosting.objects.filter(transaction_id=tx_id))
        self.assertEqual(len(postings), 2)
        self.assertEqual(sum(p.amount for p in postings), Decimal("0"))
        self.assertTrue(all(p.subcategory_id is None for p in postings))
        tx = LedgerTransaction.objects.get(pk=tx_id)
        self.assertEqual(tx.memo, "Dinner")
        self.assertEqual(list(tx.tags.values_list("name", flat=True)), ["Holiday"])

        # The new parent-consistency trigger is live after the upgrade.
        category_leg = next(p for p in postings if p.category_id)
        Category = new.get_model("pft", "Category")
        other = Category.objects.create(
            budget_file_id=category_leg.category.budget_file_id,
            name="Travel",
            kind="expense",
        )
        foreign_sub = Subcategory.objects.create(
            budget_file_id=other.budget_file_id, category=other, name="Hotels"
        )
        with self.assertRaises(IntegrityError), transaction.atomic():
            LedgerPosting.objects.filter(pk=category_leg.pk).update(
                subcategory=foreign_sub
            )

    def test_downgrade_is_clean(self):
        self._migrate(self._latest_migration())
        old = self._migrate(self.BEFORE)
        # The column and the triggers are gone; plain postings still work.
        tx_id = self._seed_existing_ledger(old)
        self.assertEqual(
            old.get_model("pft", "LedgerPosting")
            .objects.filter(transaction_id=tx_id)
            .count(),
            2,
        )
