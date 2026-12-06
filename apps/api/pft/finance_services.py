import base64
import csv
import io
import json
import logging
import uuid
import xml.etree.ElementTree as ET
import zipfile
from dataclasses import dataclass
from datetime import date, datetime, timedelta
from decimal import Decimal, InvalidOperation
from xml.sax.saxutils import escape as xml_escape

from django.db import transaction
from django.db.models import OuterRef, Q, Subquery, Sum, Value
from django.db.models.functions import Coalesce, ExtractMonth, ExtractYear, NullIf
from django.utils import timezone

from .fx_rates import convert_amount
from .models import (
    Account,
    BudgetFile,
    BudgetMonth,
    Category,
    EncryptedBackupBundle,
    EnvelopeAssignment,
    ExportJob,
    ImportJob,
    LedgerPosting,
    LedgerTransaction,
    LedgerTransactionTag,
    SavedReport,
    ScheduledTransaction,
    Subcategory,
    Tag,
    TransactionEvent,
    TransactionRule,
)

logger = logging.getLogger(__name__)


@dataclass
class ImportedRow:
    transaction_date: date
    payee: str
    memo: str
    amount: Decimal


def month_bounds(year: int, month: int):
    start = date(year, month, 1)
    if month == 12:
        end = date(year + 1, 1, 1) - timedelta(days=1)
    else:
        end = date(year, month + 1, 1) - timedelta(days=1)
    return start, end


def account_balances(budget_file: BudgetFile, as_of: date | None = None):
    """Per-account balances, each in its own currency plus converted into the
    budget file's currency (account_balances(...)[i]["converted_balance"]) -
    ROADMAP.md Phase 2's "Real multi-currency": today currency was
    display-only, this is what makes it real. `converted_balance` is None
    when no FX rate is available yet for that pair/date (see
    fx_rates.convert_amount) - callers show the native balance only rather
    than a number that looks converted but isn't.
    """
    postings = LedgerPosting.objects.filter(account__budget_file=budget_file)
    if as_of is not None:
        postings = postings.filter(transaction__transaction_date__lte=as_of)

    totals_by_account = {
        row["account_id"]: row["total"] or Decimal("0.00")
        for row in postings.values("account_id").annotate(total=Sum("amount"))
    }

    home_currency = budget_file.currency_code
    convert_as_of = as_of or timezone.now().date()
    result = []
    for account in budget_file.accounts.all().order_by("id"):
        delta = totals_by_account.get(account.id, Decimal("0.00"))
        balance = account.opening_balance + delta
        currency_code = account.effective_currency_code
        converted = convert_amount(
            balance, currency_code, home_currency, as_of=convert_as_of
        )
        result.append(
            {
                "account_id": account.id,
                "name": account.name,
                "type": account.type,
                "currency_code": currency_code,
                "opening_balance": str(account.opening_balance),
                "delta": str(delta),
                "balance": str(balance),
                "converted_balance": str(converted) if converted is not None else None,
                "converted_currency_code": home_currency,
            }
        )
    return result


def compute_net_worth(budget_file: BudgetFile, as_of: date | None = None):
    balances = account_balances(budget_file, as_of)
    total = Decimal("0.00")
    missing_rate = False
    for row in balances:
        if row["converted_balance"] is None:
            missing_rate = True
            continue
        value = Decimal(row["converted_balance"])
        if row["type"] in {Account.TYPE_CREDIT, Account.TYPE_LIABILITY}:
            total -= abs(value)
        else:
            total += value
    return {
        "type": "net_worth",
        "as_of": as_of.isoformat() if as_of else None,
        "currency_code": budget_file.currency_code,
        "total": str(total),
        # True when at least one account's balance could not be converted
        # (missing FX rate) and so is excluded from `total` - the UI should
        # say the figure is a partial total rather than presenting it as
        # complete.
        "missing_rate": missing_rate,
        "accounts": balances,
    }


def _trailing_month_start(end_date: date, months: int) -> date:
    """The first day of the month `months - 1` months before end_date's month
    - e.g. months=12 anchored on any day in Aug 2026 gives Sep 1, 2025, so the
    12 month-end boundaries built from it run Sep 2025..Aug 2026 inclusive.
    """
    total = end_date.year * 12 + (end_date.month - 1) - (months - 1)
    return date(total // 12, total % 12 + 1, 1)


def compute_net_worth_series(
    budget_file: BudgetFile,
    start_date: date | None = None,
    end_date: date | None = None,
):
    """Net worth at each calendar month-end between start_date and end_date
    (default: the trailing 12 months, ending today), from a single pass over
    postings rather than one compute_net_worth(as_of=X) call per point.

    Each account's running balance is seeded from its opening_balance and
    replayed forward through postings in transaction_date order, snapshotting
    at every month boundary - mathematically identical to account_balances(
    as_of=boundary) at each boundary (summation is commutative, and a
    snapshot only needs the postings already consumed), but O(postings) once
    instead of O(postings x points).

    Each point converts with `as_of` set to *that point's own* boundary date.
    fx_rates.convert_amount looks up the nearest rate on or before `as_of`
    (defaulting to today when omitted) - sharing one as_of across every point,
    or omitting it, would silently price months-old balances at today's rate.
    """
    today = timezone.now().date()
    end_date = end_date or today
    if start_date is None:
        start_date = _trailing_month_start(end_date, 12)

    boundaries = []
    year, month = start_date.year, start_date.month
    while True:
        _, month_end = month_bounds(year, month)
        boundary = min(month_end, end_date)
        boundaries.append(boundary)
        if boundary >= end_date:
            break
        year, month = (year + 1, 1) if month == 12 else (year, month + 1)

    accounts = list(budget_file.accounts.all().order_by("id"))
    running_balance = {account.id: account.opening_balance for account in accounts}
    home_currency = budget_file.currency_code

    postings = (
        LedgerPosting.objects.filter(
            account__budget_file=budget_file,
            transaction__transaction_date__lte=end_date,
        )
        .order_by("transaction__transaction_date")
        .values("account_id", "transaction__transaction_date", "amount")
    )
    posting_iter = iter(postings)
    pending = next(posting_iter, None)

    points = []
    for boundary in boundaries:
        while (
            pending is not None and pending["transaction__transaction_date"] <= boundary
        ):
            running_balance[pending["account_id"]] += pending["amount"]
            pending = next(posting_iter, None)

        total = Decimal("0.00")
        missing_rate = False
        for account in accounts:
            balance = running_balance[account.id]
            converted = convert_amount(
                balance, account.effective_currency_code, home_currency, as_of=boundary
            )
            if converted is None:
                missing_rate = True
                continue
            if account.type in {Account.TYPE_CREDIT, Account.TYPE_LIABILITY}:
                total -= abs(converted)
            else:
                total += converted
        points.append(
            {
                "date": boundary.isoformat(),
                "total": str(total),
                "missing_rate": missing_rate,
            }
        )

    return {
        "type": "net_worth_series",
        "start_date": start_date.isoformat(),
        "end_date": end_date.isoformat(),
        "currency_code": home_currency,
        "points": points,
    }


def compute_cash_flow(
    budget_file: BudgetFile, start_date: date, end_date: date, filters=None
):
    category_rows = (
        _filtered_category_legs(
            budget_file, start_date, end_date, filters or _NO_FILTERS
        )
        .values("category__kind")
        .annotate(total=Sum("amount"))
    )

    income = Decimal("0.00")
    expenses = Decimal("0.00")
    for row in category_rows:
        total = row["total"] or Decimal("0.00")
        if row["category__kind"] == Category.KIND_INCOME:
            income += abs(total)
        else:
            expenses += abs(total)

    return {
        "type": "cash_flow",
        "start_date": start_date.isoformat(),
        "end_date": end_date.isoformat(),
        "income": str(income),
        "expenses": str(expenses),
        "net": str(income - expenses),
    }


def compute_monthly_cash_flow(
    budget_file: BudgetFile, start_date: date, end_date: date
):
    """Income and expenses per calendar month, from the category legs.

    The dashboard chart wants both series in one call. Signs follow the ledger
    convention: income-category postings are negative (value leaves the income
    category for an account), expense postings positive - both reported as
    magnitudes here.
    """
    rows = (
        LedgerPosting.objects.filter(
            transaction__budget_file=budget_file,
            transaction__transaction_date__gte=start_date,
            transaction__transaction_date__lte=end_date,
            category__isnull=False,
        )
        .annotate(year=ExtractYear("transaction__transaction_date"))
        .annotate(month=ExtractMonth("transaction__transaction_date"))
        .values("year", "month", "category__kind")
        .annotate(total=Sum("amount"))
    )

    buckets: dict[tuple[int, int], dict[str, Decimal]] = {}
    for row in rows:
        bucket = buckets.setdefault(
            (row["year"], row["month"]),
            {"income": Decimal("0.00"), "expenses": Decimal("0.00")},
        )
        total = row["total"] or Decimal("0.00")
        if row["category__kind"] == Category.KIND_INCOME:
            bucket["income"] += abs(total)
        else:
            bucket["expenses"] += abs(total)

    return {
        "type": "monthly_cash_flow",
        "start_date": start_date.isoformat(),
        "end_date": end_date.isoformat(),
        "rows": [
            {
                "year": year,
                "month": month,
                "income": str(values["income"]),
                "expenses": str(values["expenses"]),
                "net": str(values["income"] - values["expenses"]),
            }
            for (year, month), values in sorted(buckets.items())
        ],
    }


def compute_spending_trends(
    budget_file: BudgetFile, start_date: date, end_date: date, filters=None
):
    rows = (
        _filtered_category_legs(
            budget_file, start_date, end_date, filters or _NO_FILTERS, ignore_kind=True
        )
        .filter(category__kind=Category.KIND_EXPENSE)
        .annotate(year=ExtractYear("transaction__transaction_date"))
        .annotate(month=ExtractMonth("transaction__transaction_date"))
        .values("year", "month", "category__id", "category__name")
        .annotate(total=Sum("amount"))
        .order_by("year", "month", "category__name")
    )

    return {
        "type": "spending_trends",
        "start_date": start_date.isoformat(),
        "end_date": end_date.isoformat(),
        "rows": [
            {
                "year": row["year"],
                "month": row["month"],
                "category_id": row["category__id"],
                "category": row["category__name"],
                "amount": str(row["total"] or Decimal("0.00")),
            }
            for row in rows
        ],
    }


def compute_cash_flow_sankey(  # noqa: C901 - top-N bucketing either side of the hub
    budget_file: BudgetFile, start_date: date, end_date: date, top_n: int = 8
):
    """A cash-flow Sankey: top income categories -> one hub -> top expense
    categories, each side capped to top_n by total with the remainder folded
    into "Other income"/"Other expenses". Matches compute_cash_flow's and
    compute_spending_trends' precedent of summing raw native-currency amounts
    with no FX conversion - a multi-currency budget file already gets an
    unconverted total from those two today, and this stays consistent with
    them rather than silently being more correct on its own.

    Single-hub topology, not Income hub -> Expenses hub: a two-hub design
    leaves the "Expenses" hub's inflow != outflow whenever expenses > income -
    a common case, not an edge case - and recharts' Sankey assumes flow
    conservation at each node. A "Savings" (surplus) or "From savings"
    (deficit) node absorbs exactly the difference on whichever side needs it,
    so the hub's inflow always equals its outflow.
    """
    top_n = min(max(int(top_n), 1), 20)

    def _category_totals(kind):
        rows = (
            LedgerPosting.objects.filter(
                transaction__budget_file=budget_file,
                transaction__transaction_date__gte=start_date,
                transaction__transaction_date__lte=end_date,
                category__kind=kind,
            )
            .values("category__name")
            .annotate(total=Sum("amount"))
        )
        # category names are unique per budget_file (unique_category_name_
        # per_budget_file), so grouping by name alone can't collide two
        # distinct categories together.
        return {
            row["category__name"]: abs(row["total"] or Decimal("0.00")) for row in rows
        }

    def _top_and_other(totals):
        # Amount descending, category name ascending as a tiebreak - without
        # it, two same-total categories would split the top_n/Other boundary
        # based on incidental queryset iteration order instead of reliably.
        ordered = sorted(totals.items(), key=lambda item: (-item[1], item[0]))
        other_total = sum((amount for _, amount in ordered[top_n:]), Decimal("0.00"))
        return ordered[:top_n], other_total

    income_totals = _category_totals(Category.KIND_INCOME)
    expense_totals = _category_totals(Category.KIND_EXPENSE)
    top_income, other_income = _top_and_other(income_totals)
    top_expense, other_expense = _top_and_other(expense_totals)
    total_income = sum(income_totals.values(), Decimal("0.00"))
    total_expense = sum(expense_totals.values(), Decimal("0.00"))

    income_entries = list(top_income)
    if other_income > 0:
        income_entries.append(("Other income", other_income))
    if total_expense > total_income:
        income_entries.append(("From savings", total_expense - total_income))

    expense_entries = list(top_expense)
    if other_expense > 0:
        expense_entries.append(("Other expenses", other_expense))
    if total_income > total_expense:
        expense_entries.append(("Savings", total_income - total_expense))

    nodes = []
    links = []
    if income_entries or expense_entries:
        # Every node first, left to right, so index arithmetic never has to
        # look ahead: income category nodes, then the hub, then expense
        # category nodes. Links are then just "each side's nodes <-> hub".
        # Each node carries its own side ("income"/"hub"/"expense") - the
        # frontend colors by flow direction (a diverging in-vs-out scheme),
        # and reading that off an explicit field is far more robust than
        # having it re-derive direction from recharts' internal node depth.
        income_indices = []
        for name, amount in income_entries:
            income_indices.append((len(nodes), amount))
            nodes.append({"name": name, "side": "income"})

        hub_index = len(nodes)
        nodes.append({"name": "Income", "side": "hub"})

        expense_indices = []
        for name, amount in expense_entries:
            expense_indices.append((len(nodes), amount))
            nodes.append({"name": name, "side": "expense"})

        for index, amount in income_indices:
            links.append({"source": index, "target": hub_index, "value": str(amount)})
        for index, amount in expense_indices:
            links.append({"source": hub_index, "target": index, "value": str(amount)})

    return {
        "type": "cash_flow_sankey",
        "start_date": start_date.isoformat(),
        "end_date": end_date.isoformat(),
        "nodes": nodes,
        "links": links,
    }


# (cadence label, target gap in days, tolerance in days)
_SUBSCRIPTION_CADENCES = [
    ("weekly", 7, 2),
    ("biweekly", 14, 3),
    ("monthly", 30, 4),
    ("quarterly", 91, 7),
    ("yearly", 365, 15),
]
_MONTHLY_EQUIVALENT_FACTOR = {
    "weekly": Decimal("30") / Decimal("7"),
    "biweekly": Decimal("30") / Decimal("14"),
    "monthly": Decimal("1"),
    "quarterly": Decimal("1") / Decimal("3"),
    "yearly": Decimal("1") / Decimal("12"),
}
_SUBSCRIPTION_MIN_OCCURRENCES = 3
_SUBSCRIPTION_CONFIDENCE_THRESHOLD = 0.7


def compute_subscriptions(budget_file: BudgetFile):
    """Detect likely recurring charges from transaction history - payee, a
    roughly-regular interval, and a roughly-consistent amount - as opposed to
    ScheduledTransaction, which only knows about recurrence a user declared
    explicitly. Already-scheduled transactions are excluded so a real
    ScheduledTransaction doesn't also get "discovered" and shown twice.

    No FX conversion, matching compute_cash_flow/compute_spending_trends'
    own precedent - amounts are native-currency, and a payee's charges are
    expected to already share one currency in practice.
    """
    rows = (
        LedgerTransaction.objects.filter(budget_file=budget_file, payee__isnull=False)
        .exclude(source_type=LedgerTransaction.SOURCE_SCHEDULED)
        .annotate(
            # A ledger transaction has no amount column - see
            # LedgerTransactionViewSet.get_queryset. The category legs sum to a
            # positive amount for spending and a negative one for income, so
            # the sign is kept: a monthly salary is perfectly regular, but it is
            # not a recurring *charge*, and taking the magnitude here listed
            # paychecks as subscriptions.
            amount=Coalesce(
                Sum("postings__amount", filter=Q(postings__category__isnull=False)),
                Value(Decimal("0.00")),
            )
        )
        .filter(amount__gt=Decimal("0.00"))
        .values("payee_id", "payee__name", "transaction_date", "amount")
        .order_by("payee_id", "transaction_date")
    )

    by_payee: dict[int, dict] = {}
    for row in rows:
        entry = by_payee.setdefault(
            row["payee_id"], {"name": row["payee__name"], "rows": []}
        )
        entry["rows"].append((row["transaction_date"], row["amount"]))

    subscriptions = []
    for payee_id, entry in by_payee.items():
        payee_rows = entry["rows"]
        if len(payee_rows) < _SUBSCRIPTION_MIN_OCCURRENCES:
            continue

        dates = [item[0] for item in payee_rows]
        amounts = sorted(item[1] for item in payee_rows)
        gaps = [(dates[i + 1] - dates[i]).days for i in range(len(dates) - 1)]
        if not gaps:
            continue

        best_cadence, best_gap_fit = None, 0.0
        for cadence, target_days, tolerance in _SUBSCRIPTION_CADENCES:
            matching = sum(1 for gap in gaps if abs(gap - target_days) <= tolerance)
            gap_fit = matching / len(gaps)
            if gap_fit > best_gap_fit:
                best_cadence, best_gap_fit = cadence, gap_fit

        median_amount = amounts[len(amounts) // 2]
        # A price change shouldn't break detection - a fixed floor keeps the
        # band from collapsing to nothing on a cheap, exactly-flat charge.
        amount_tolerance = max(median_amount * Decimal("0.15"), Decimal("1.00"))
        amount_matches = sum(
            1 for amount in amounts if abs(amount - median_amount) <= amount_tolerance
        )
        amount_fit = amount_matches / len(amounts)

        # Both dimensions must independently clear the bar - averaging them
        # would let a payee with perfectly regular timing but wildly random
        # amounts (or vice versa) slip through on the other one's strength.
        if (
            best_gap_fit < _SUBSCRIPTION_CONFIDENCE_THRESHOLD
            or amount_fit < _SUBSCRIPTION_CONFIDENCE_THRESHOLD
        ):
            continue

        monthly_equivalent = (
            median_amount * _MONTHLY_EQUIVALENT_FACTOR[best_cadence]
        ).quantize(Decimal("0.01"))
        subscriptions.append(
            {
                "payee_id": payee_id,
                "payee": entry["name"],
                "cadence": best_cadence,
                "amount": str(median_amount),
                "monthly_equivalent": str(monthly_equivalent),
                "occurrences": len(payee_rows),
                "last_charge_date": dates[-1].isoformat(),
                "confidence": round(min(best_gap_fit, amount_fit), 2),
            }
        )

    subscriptions.sort(
        key=lambda item: Decimal(item["monthly_equivalent"]), reverse=True
    )
    total_monthly_equivalent = sum(
        (Decimal(item["monthly_equivalent"]) for item in subscriptions), Decimal("0.00")
    )

    return {
        "type": "subscriptions",
        "subscriptions": subscriptions,
        "total_monthly_equivalent": str(total_monthly_equivalent),
    }


# 50 years - a backstop, not a realistic answer. If minimum payments don't
# even cover a month's interest, balances grow forever; without a cap the
# simulation would just never terminate.
_DEBT_PAYOFF_MAX_MONTHS = 600


def compute_debt_payoff_projection(  # noqa: C901 - month-by-month simulation loop
    budget_file: BudgetFile,
    strategy: str = "avalanche",
    extra_payment: Decimal | None = None,
):
    """A month-by-month snowball/avalanche payoff simulation across every
    credit/liability account with a balance.

    Every debt account is converted to the budget file's home currency (via
    fx_rates.convert_amount, as of today - there is no historical lookback
    question here the way there is for a past-dated report, since a
    projection is inherently forward-looking from now) so balances can be
    meaningfully summed and ranked against each other; an account missing a
    rate is excluded with a reason rather than folded in as a wrong number,
    matching account_balances' own precedent. interest_rate/minimum_payment
    are both required per account for the same reason: a guessed 0% or $0
    would silently understate real interest or imply no real obligation.

    Every month, every open debt accrues interest and gets at least its
    minimum payment; extra_payment plus the now-freed minimum payments of
    already-paid-off debts all go to the single highest-priority debt
    (snowball: smallest balance first; avalanche: highest rate first) until
    it's paid off, then the next.
    """
    if strategy not in ("snowball", "avalanche"):
        raise ValueError("strategy must be 'snowball' or 'avalanche'.")
    extra_payment = extra_payment if extra_payment is not None else Decimal("0.00")

    today = timezone.now().date()
    home_currency = budget_file.currency_code

    debts = []
    excluded = []
    accounts = Account.objects.filter(
        budget_file=budget_file,
        is_archived=False,
        type__in=[Account.TYPE_CREDIT, Account.TYPE_LIABILITY],
    ).order_by("id")
    for account in accounts:
        native_balance = abs(account.current_balance)
        if native_balance <= 0:
            continue
        if account.interest_rate is None or account.minimum_payment is None:
            excluded.append(
                {
                    "account_id": account.id,
                    "account": account.name,
                    "reason": "missing_interest_rate_or_minimum_payment",
                }
            )
            continue
        converted_balance = convert_amount(
            native_balance, account.effective_currency_code, home_currency, as_of=today
        )
        converted_minimum = convert_amount(
            account.minimum_payment,
            account.effective_currency_code,
            home_currency,
            as_of=today,
        )
        if converted_balance is None or converted_minimum is None:
            excluded.append(
                {
                    "account_id": account.id,
                    "account": account.name,
                    "reason": "missing_fx_rate",
                }
            )
            continue
        debts.append(
            {
                "account_id": account.id,
                "account": account.name,
                "balance": converted_balance,
                "rate": account.interest_rate,
                "minimum_payment": converted_minimum,
            }
        )

    if strategy == "snowball":
        debts.sort(key=lambda d: (d["balance"], d["account"]))
    else:
        debts.sort(key=lambda d: (-d["rate"], d["account"]))

    if not debts:
        return {
            "type": "debt_payoff",
            "strategy": strategy,
            "extra_payment": str(extra_payment),
            "currency_code": home_currency,
            "months_to_debt_free": 0,
            "total_interest_paid": "0.00",
            "payoff_order": [],
            "schedule": [],
            "excluded": excluded,
        }

    remaining = {d["account_id"]: d["balance"] for d in debts}
    monthly_rate = {
        d["account_id"]: d["rate"] / Decimal("100") / Decimal("12") for d in debts
    }
    minimum_payment = {d["account_id"]: d["minimum_payment"] for d in debts}
    interest_paid = {d["account_id"]: Decimal("0.00") for d in debts}
    payoff_month: dict[int, int] = {}

    schedule = []
    total_interest = Decimal("0.00")
    month = 0
    while (
        any(balance > 0 for balance in remaining.values())
        and month < _DEBT_PAYOFF_MAX_MONTHS
    ):
        month += 1
        freed_up_minimums = sum(
            (
                minimum_payment[d["account_id"]]
                for d in debts
                if remaining[d["account_id"]] <= 0
            ),
            Decimal("0.00"),
        )
        available_extra = extra_payment + freed_up_minimums
        target_id = next(
            (d["account_id"] for d in debts if remaining[d["account_id"]] > 0), None
        )

        for d in debts:
            acc_id = d["account_id"]
            if remaining[acc_id] <= 0:
                continue
            interest = (remaining[acc_id] * monthly_rate[acc_id]).quantize(
                Decimal("0.01")
            )
            remaining[acc_id] += interest
            total_interest += interest
            interest_paid[acc_id] += interest

            payment = minimum_payment[acc_id]
            if acc_id == target_id:
                payment += available_extra
            payment = min(payment, remaining[acc_id])
            remaining[acc_id] -= payment

            if remaining[acc_id] <= 0 and acc_id not in payoff_month:
                payoff_month[acc_id] = month

        schedule.append(
            {
                "month": month,
                "total_balance": str(
                    sum(remaining.values(), Decimal("0.00")).quantize(Decimal("0.01"))
                ),
            }
        )

    all_paid_off = all(balance <= 0 for balance in remaining.values())
    payoff_order = [
        {
            "account_id": d["account_id"],
            "account": d["account"],
            "payoff_month": payoff_month.get(d["account_id"]),
            "interest_paid": str(
                interest_paid[d["account_id"]].quantize(Decimal("0.01"))
            ),
        }
        for d in sorted(
            debts,
            key=lambda d: payoff_month.get(
                d["account_id"], _DEBT_PAYOFF_MAX_MONTHS + 1
            ),
        )
    ]

    return {
        "type": "debt_payoff",
        "strategy": strategy,
        "extra_payment": str(extra_payment),
        "currency_code": home_currency,
        # None means the minimum payments alone can't ever clear the debt at
        # this interest rate within the simulation's cap - not "unknown", a
        # real answer worth surfacing plainly rather than a misleading number.
        "months_to_debt_free": month if all_paid_off else None,
        "total_interest_paid": str(total_interest.quantize(Decimal("0.01"))),
        "payoff_order": payoff_order,
        "schedule": schedule,
        "excluded": excluded,
    }


# ---- Dimension reports: categories/subcategories, tags, accounts ------------
#
# These three share one filter vocabulary (`_ReportFilters`), so a report can
# combine date range + account + category + subcategory + tag and every
# report reads the combination the same way:
#
#   - category_ids / subcategory_ids restrict which *legs* count. Filtering a
#     split transaction by "Food" counts its Food leg, not its whole amount.
#   - account_ids / tag_ids restrict which *transactions* count (a tag or a
#     paying account belongs to the transaction, not to one leg).
#
# Every transaction-level restriction is applied as `transaction_id IN
# (subquery)`, never as a join, so a transaction carrying two of the selected
# tags is still one set of legs - it can never be summed twice.
#
# Amounts: category legs are in the currency of the transaction's account leg
# (a posting has no currency of its own). Totals are grouped by that currency
# and converted to the budget file's currency at the report's end date with
# fx_rates.convert_amount - the same as-of conversion account_balances uses.
# A currency with no rate yet is left out of converted totals and flagged
# with `missing_rate`, never guessed at.


@dataclass
class _ReportFilters:
    kind: str | None
    account_ids: list[int]
    category_ids: list[int]
    subcategory_ids: list[int]
    tag_ids: list[int]
    tags_match: str

    def as_dict(self):
        return {
            "kind": self.kind,
            "account_ids": self.account_ids,
            "category_ids": self.category_ids,
            "subcategory_ids": self.subcategory_ids,
            "tag_ids": self.tag_ids,
            "tags_match": self.tags_match,
        }


def _report_id_list(payload: dict, key: str) -> list[int]:
    raw = payload.get(key)
    if raw in (None, "", []):
        return []
    if not isinstance(raw, list | tuple):
        raw = [raw]
    ids = []
    for item in raw:
        for part in str(item).split(","):
            part = part.strip()
            if not part:
                continue
            try:
                ids.append(int(part))
            except ValueError as exc:
                raise ValueError(f"{key} must be a list of integer ids.") from exc
    return sorted(set(ids))


def _report_filters(budget_file: BudgetFile, payload: dict, *, default_kind=None):
    """Parse and ownership-check the shared report filters.

    Ids that do not belong to this budget file are a ValueError (-> 400), not
    an empty result: an empty report would look like "you spent nothing on
    that", which is a wrong answer rather than a refused question - and it
    would also be an oracle for whether some other tenant's id exists.
    """
    kind = payload.get("kind", default_kind)
    if kind in ("", "all"):
        kind = None
    if kind not in (None, Category.KIND_INCOME, Category.KIND_EXPENSE):
        raise ValueError("kind must be 'income', 'expense' or 'all'.")

    tags_match = payload.get("tags_match") or "any"
    if tags_match not in ("any", "all"):
        raise ValueError("tags_match must be 'any' or 'all'.")

    filters = _ReportFilters(
        kind=kind,
        account_ids=_report_id_list(payload, "account_ids"),
        category_ids=_report_id_list(payload, "category_ids"),
        subcategory_ids=_report_id_list(payload, "subcategory_ids"),
        tag_ids=_report_id_list(payload, "tag_ids"),
        tags_match=tags_match,
    )

    for ids, model, label in (
        (filters.account_ids, Account, "account"),
        (filters.category_ids, Category, "category"),
        (filters.subcategory_ids, Subcategory, "subcategory"),
        (filters.tag_ids, Tag, "tag"),
    ):
        if not ids:
            continue
        owned = set(
            model.objects.filter(budget_file=budget_file, id__in=ids).values_list(
                "id", flat=True
            )
        )
        unknown = set(ids) - owned
        if unknown:
            raise ValueError(f"Unknown {label} ids for this budget file.")
    return filters


def _transaction_scope(filters: _ReportFilters):
    """Transaction-level restrictions as a list of `transaction_id IN` subqueries."""
    scopes = []
    if filters.account_ids:
        scopes.append(
            LedgerPosting.objects.filter(account_id__in=filters.account_ids).values(
                "transaction_id"
            )
        )
    if filters.tag_ids:
        if filters.tags_match == "all":
            for tag_id in filters.tag_ids:
                scopes.append(
                    LedgerTransactionTag.objects.filter(tag_id=tag_id).values(
                        "transaction_id"
                    )
                )
        else:
            scopes.append(
                LedgerTransactionTag.objects.filter(tag_id__in=filters.tag_ids).values(
                    "transaction_id"
                )
            )
    return scopes


def _filtered_category_legs(
    budget_file: BudgetFile,
    start_date: date,
    end_date: date,
    filters: _ReportFilters,
    *,
    ignore_kind: bool = False,
):
    legs = LedgerPosting.objects.filter(
        transaction__budget_file=budget_file,
        transaction__transaction_date__gte=start_date,
        transaction__transaction_date__lte=end_date,
        category__isnull=False,
    )
    if filters.kind and not ignore_kind:
        legs = legs.filter(category__kind=filters.kind)
    if filters.category_ids:
        legs = legs.filter(category_id__in=filters.category_ids)
    if filters.subcategory_ids:
        legs = legs.filter(subcategory_id__in=filters.subcategory_ids)
    for scope in _transaction_scope(filters):
        legs = legs.filter(transaction_id__in=scope)
    return legs


def _with_leg_currency(legs, budget_file: BudgetFile):
    """Annotate each category leg with the currency of its transaction's
    (first) account leg - blank currency codes fall back to the file's."""
    account_currency = (
        LedgerPosting.objects.filter(
            transaction_id=OuterRef("transaction_id"), account__isnull=False
        )
        .order_by("sort_order", "id")
        .values("account__currency_code")[:1]
    )
    return legs.annotate(
        leg_currency=Coalesce(
            NullIf(Subquery(account_currency), Value("")),
            Value(budget_file.currency_code),
        )
    )


class _Converter:
    """Convert per-currency totals into the budget file's currency, once per
    currency, remembering whether any currency had no rate."""

    def __init__(self, budget_file: BudgetFile, as_of: date):
        self.home = budget_file.currency_code
        self.as_of = as_of
        self.missing_rate = False
        self.missing_currencies: set[str] = set()

    def __call__(self, amount: Decimal, currency: str) -> Decimal | None:
        if not currency or currency == self.home:
            return amount
        converted = convert_amount(amount, currency, self.home, as_of=self.as_of)
        if converted is None:
            self.missing_rate = True
            self.missing_currencies.add(currency)
            return None
        return converted.quantize(Decimal("0.01"))


def _signed_for_kind(amount: Decimal, kind: str) -> Decimal:
    """Category legs are positive for spending and negative for income (see
    compute_monthly_cash_flow). Report both as "how much", so a refund on an
    expense category still reduces that category's spending."""
    return -amount if kind == Category.KIND_INCOME else amount


def _percent(part: Decimal, whole: Decimal):
    if not whole:
        return None
    return float((part / whole * 100).quantize(Decimal("0.1")))


def _category_tree(rows, convert: _Converter):
    """Fold (category, subcategory, currency) aggregate rows into a
    category -> subcategory tree with converted amounts, percentages and
    distinct transaction counts."""
    categories: dict[int, dict] = {}
    for row in rows:
        converted = convert(row["total"] or Decimal("0.00"), row["leg_currency"])
        if converted is None:
            continue
        amount = _signed_for_kind(converted, row["category__kind"])
        node = categories.setdefault(
            row["category_id"],
            {
                "category_id": row["category_id"],
                "category": row["category__name"],
                "kind": row["category__kind"],
                "group": row["category__group__name"],
                "amount": Decimal("0.00"),
                "transaction_ids": set(),
                "subcategories": {},
            },
        )
        node["amount"] += amount
        node["transaction_ids"].update(row["transaction_ids"])
        sub = node["subcategories"].setdefault(
            row["subcategory_id"],
            {
                "subcategory_id": row["subcategory_id"],
                "subcategory": row["subcategory__name"],
                "amount": Decimal("0.00"),
                "transaction_ids": set(),
            },
        )
        sub["amount"] += amount
        sub["transaction_ids"].update(row["transaction_ids"])
    return categories


def _aggregate_legs_by_category(legs, budget_file: BudgetFile):
    """(category, subcategory, currency) totals plus the transaction ids
    behind each - ids are needed for distinct counts across currencies."""
    rows = (
        _with_leg_currency(legs, budget_file)
        .values(
            "category_id",
            "category__name",
            "category__kind",
            "category__group__name",
            "subcategory_id",
            "subcategory__name",
            "leg_currency",
        )
        .annotate(total=Sum("amount"))
        .order_by()
    )
    rows = list(rows)
    if not rows:
        return rows
    # Transaction ids per group: one extra grouped query rather than an
    # ArrayAgg (keeps this independent of django.contrib.postgres).
    id_rows = (
        _with_leg_currency(legs, budget_file)
        .values("category_id", "subcategory_id", "leg_currency", "transaction_id")
        .distinct()
        .order_by()
    )
    ids_by_key: dict[tuple, set[int]] = {}
    for id_row in id_rows:
        key = (id_row["category_id"], id_row["subcategory_id"], id_row["leg_currency"])
        ids_by_key.setdefault(key, set()).add(id_row["transaction_id"])
    for row in rows:
        key = (row["category_id"], row["subcategory_id"], row["leg_currency"])
        row["transaction_ids"] = ids_by_key.get(key, set())
    return rows


def _serialize_category_tree(categories: dict, total: Decimal):
    result = []
    for node in sorted(
        categories.values(), key=lambda item: (-item["amount"], item["category"])
    ):
        subcategories = [
            {
                "subcategory_id": sub["subcategory_id"],
                # null means "no subcategory" - legs filed under the parent
                # category only (every pre-subcategory posting, for one).
                "subcategory": sub["subcategory"],
                "amount": str(sub["amount"]),
                "percent_of_category": _percent(sub["amount"], node["amount"]),
                "percent": _percent(sub["amount"], total),
                "transaction_count": len(sub["transaction_ids"]),
            }
            for sub in sorted(
                node["subcategories"].values(),
                key=lambda item: (
                    item["subcategory_id"] is None,
                    -item["amount"],
                    item["subcategory"] or "",
                ),
            )
        ]
        result.append(
            {
                "category_id": node["category_id"],
                "category": node["category"],
                "kind": node["kind"],
                "group": node["group"],
                "amount": str(node["amount"]),
                "percent": _percent(node["amount"], total),
                "transaction_count": len(node["transaction_ids"]),
                "subcategories": subcategories,
            }
        )
    return result


def compute_category_breakdown(
    budget_file: BudgetFile,
    start_date: date,
    end_date: date,
    filters: _ReportFilters,
):
    """Spending (or income) per category with a per-subcategory drill-down.

    `kind` defaults to expense: a percentage-of-total across income and
    expense mixed together does not mean anything.
    """
    legs = _filtered_category_legs(budget_file, start_date, end_date, filters)
    convert = _Converter(budget_file, end_date)
    rows = _aggregate_legs_by_category(legs, budget_file)
    categories = _category_tree(rows, convert)
    total = sum((node["amount"] for node in categories.values()), Decimal("0.00"))
    transaction_ids = set().union(
        *(node["transaction_ids"] for node in categories.values())
    )
    return {
        "type": SavedReport.TYPE_CATEGORY_BREAKDOWN,
        "start_date": start_date.isoformat(),
        "end_date": end_date.isoformat(),
        "currency_code": budget_file.currency_code,
        "filters": filters.as_dict(),
        "total": str(total),
        "transaction_count": len(transaction_ids),
        "missing_rate": convert.missing_rate,
        "categories": _serialize_category_tree(categories, total),
    }


TAG_REPORT_TRANSACTION_LIMIT = 500


def compute_tag_spending(
    budget_file: BudgetFile,
    start_date: date,
    end_date: date,
    filters: _ReportFilters,
):
    """What a tag (or several) cost: a union total, per-tag totals for
    comparison, a category/subcategory breakdown and the transactions.

    Aggregate semantics when several tags are selected:

      - `total` / `transaction_count` / `categories` cover the *union*: every
        transaction carrying at least one selected tag (or all of them, with
        tags_match="all"), each counted exactly once however many of the
        selected tags it carries.
      - `tags[]` is each tag on its own, for side-by-side comparison. A
        transaction tagged both "Goa Trip" and "Family Vacation" appears in
        both rows - so those rows can sum to more than `total`, and
        `overlap_amount` says by exactly how much.

    With no tag selected, every tag in the file is compared and the union is
    "all tagged transactions".
    """
    selected_tag_ids = filters.tag_ids or list(
        Tag.objects.filter(budget_file=budget_file).values_list("id", flat=True)
    )
    union_filters = _ReportFilters(**{**filters.as_dict(), "tag_ids": selected_tag_ids})
    convert = _Converter(budget_file, end_date)

    if not selected_tag_ids:
        legs = LedgerPosting.objects.none()
    else:
        legs = _filtered_category_legs(budget_file, start_date, end_date, union_filters)

    rows = _aggregate_legs_by_category(legs, budget_file)
    categories = _category_tree(rows, convert)
    total = sum((node["amount"] for node in categories.values()), Decimal("0.00"))
    union_ids = set().union(*(node["transaction_ids"] for node in categories.values()))

    # Per-tag rows: the same legs, attributed to each selected tag they carry.
    per_tag = []
    tags = Tag.objects.filter(budget_file=budget_file, id__in=selected_tag_ids)
    tag_links = LedgerTransactionTag.objects.filter(
        tag_id__in=selected_tag_ids, transaction_id__in=union_ids
    ).values_list("tag_id", "transaction_id")
    tx_ids_by_tag: dict[int, set[int]] = {}
    for tag_id, transaction_id in tag_links:
        tx_ids_by_tag.setdefault(tag_id, set()).add(transaction_id)

    amount_by_tx: dict[int, Decimal] = {}
    if union_ids:
        for row in (
            _with_leg_currency(legs, budget_file)
            .values("transaction_id", "category__kind", "leg_currency")
            .annotate(total=Sum("amount"))
            .order_by()
        ):
            converted = convert(row["total"] or Decimal("0.00"), row["leg_currency"])
            if converted is None:
                continue
            amount_by_tx[row["transaction_id"]] = amount_by_tx.get(
                row["transaction_id"], Decimal("0.00")
            ) + _signed_for_kind(converted, row["category__kind"])

    for tag in tags.order_by("name", "id"):
        ids = tx_ids_by_tag.get(tag.id, set())
        amount = sum(
            (amount_by_tx.get(tx_id, Decimal("0.00")) for tx_id in ids),
            Decimal("0.00"),
        )
        per_tag.append(
            {
                "tag_id": tag.id,
                "tag": tag.name,
                "amount": str(amount),
                "percent": _percent(amount, total),
                "transaction_count": len(ids),
            }
        )
    per_tag.sort(key=lambda row: (-Decimal(row["amount"]), row["tag"]))
    per_tag_sum = sum((Decimal(row["amount"]) for row in per_tag), Decimal("0.00"))

    transactions = []
    if union_ids:
        tx_queryset = (
            LedgerTransaction.objects.filter(id__in=union_ids)
            .select_related("payee")
            .prefetch_related(
                "postings__account", "postings__category", "postings__subcategory"
            )
            .order_by("-transaction_date", "-id")[:TAG_REPORT_TRANSACTION_LIMIT]
        )
        tags_by_tx: dict[int, list[dict]] = {}
        for link in LedgerTransactionTag.objects.filter(
            transaction_id__in=union_ids
        ).select_related("tag"):
            tags_by_tx.setdefault(link.transaction_id, []).append(
                {"id": link.tag_id, "name": link.tag.name}
            )
        for ledger_tx in tx_queryset:
            postings = list(ledger_tx.postings.all())
            account_leg = next((p for p in postings if p.account_id), None)
            transactions.append(
                {
                    "id": ledger_tx.id,
                    "transaction_date": ledger_tx.transaction_date.isoformat(),
                    "payee": ledger_tx.payee.name if ledger_tx.payee else "",
                    "memo": ledger_tx.memo,
                    "amount": str(amount_by_tx.get(ledger_tx.id, Decimal("0.00"))),
                    "account": account_leg.account.name if account_leg else "",
                    "categories": [
                        {
                            "category": p.category.name,
                            "subcategory": p.subcategory.name
                            if p.subcategory
                            else None,
                        }
                        for p in postings
                        if p.category_id
                    ],
                    "tags": sorted(
                        tags_by_tx.get(ledger_tx.id, []), key=lambda t: t["name"]
                    ),
                }
            )

    return {
        "type": SavedReport.TYPE_TAG_SPENDING,
        "start_date": start_date.isoformat(),
        "end_date": end_date.isoformat(),
        "currency_code": budget_file.currency_code,
        "filters": union_filters.as_dict() if filters.tag_ids else filters.as_dict(),
        "total": str(total),
        "transaction_count": len(union_ids),
        "overlap_amount": str(per_tag_sum - total),
        "missing_rate": convert.missing_rate,
        "tags": per_tag,
        "categories": _serialize_category_tree(categories, total),
        "transactions": transactions,
        "transactions_truncated": len(union_ids) > TAG_REPORT_TRANSACTION_LIMIT,
    }


def compute_account_summary(
    budget_file: BudgetFile,
    start_date: date,
    end_date: date,
    filters: _ReportFilters,
):
    """Per account: income and expenses booked through it, transfers in and
    out, opening/closing balance and a monthly trend - in the account's own
    currency (no conversion needed: every figure belongs to one account) plus
    a converted closing balance for comparing across currencies.

    Attribution: a category leg belongs to the account of its transaction's
    (first) account leg - the paying account for an expense, the receiving
    account for income. Category/subcategory/tag/kind filters narrow which
    category legs count toward income and expenses; balances and transfers
    are always the account's whole truth, since a balance filtered by
    category is not a balance.
    """
    accounts = Account.objects.filter(budget_file=budget_file).order_by("id")
    if filters.account_ids:
        accounts = accounts.filter(id__in=filters.account_ids)
    accounts = list(accounts)
    account_ids = [account.id for account in accounts]

    paying_account = (
        LedgerPosting.objects.filter(
            transaction_id=OuterRef("transaction_id"), account__isnull=False
        )
        .order_by("sort_order", "id")
        .values("account_id")[:1]
    )
    legs = _filtered_category_legs(budget_file, start_date, end_date, filters).annotate(
        paying_account_id=Subquery(paying_account)
    )
    legs = legs.filter(paying_account_id__in=account_ids)

    flows: dict[int, dict] = {
        account_id: {"income": Decimal("0.00"), "expenses": Decimal("0.00")}
        for account_id in account_ids
    }
    tx_ids: dict[int, set[int]] = {account_id: set() for account_id in account_ids}
    for row in (
        legs.values("paying_account_id", "category__kind")
        .annotate(total=Sum("amount"))
        .order_by()
    ):
        bucket = flows[row["paying_account_id"]]
        total = row["total"] or Decimal("0.00")
        if row["category__kind"] == Category.KIND_INCOME:
            bucket["income"] += -total
        else:
            bucket["expenses"] += total
    for row in legs.values("paying_account_id", "transaction_id").distinct().order_by():
        tx_ids[row["paying_account_id"]].add(row["transaction_id"])

    trend: dict[tuple[int, int, int], dict] = {}
    for row in (
        legs.annotate(year=ExtractYear("transaction__transaction_date"))
        .annotate(month=ExtractMonth("transaction__transaction_date"))
        .values("paying_account_id", "year", "month", "category__kind")
        .annotate(total=Sum("amount"))
        .order_by()
    ):
        bucket = trend.setdefault(
            (row["paying_account_id"], row["year"], row["month"]),
            {"income": Decimal("0.00"), "expenses": Decimal("0.00")},
        )
        total = row["total"] or Decimal("0.00")
        if row["category__kind"] == Category.KIND_INCOME:
            bucket["income"] += -total
        else:
            bucket["expenses"] += total

    # Transfers: account legs of transactions that have no category leg at all.
    transfer_legs = LedgerPosting.objects.filter(
        account_id__in=account_ids,
        transaction__transaction_date__gte=start_date,
        transaction__transaction_date__lte=end_date,
    ).exclude(
        transaction_id__in=LedgerPosting.objects.filter(category__isnull=False).values(
            "transaction_id"
        )
    )
    transfers: dict[int, dict] = {
        account_id: {"in": Decimal("0.00"), "out": Decimal("0.00")}
        for account_id in account_ids
    }
    for row in (
        transfer_legs.values("account_id")
        .annotate(
            incoming=Coalesce(
                Sum("amount", filter=Q(amount__gt=0)), Value(Decimal("0.00"))
            ),
            outgoing=Coalesce(
                Sum("amount", filter=Q(amount__lt=0)), Value(Decimal("0.00"))
            ),
        )
        .order_by()
    ):
        transfers[row["account_id"]]["in"] += row["incoming"]
        transfers[row["account_id"]]["out"] += -row["outgoing"]

    def balance_as_of(as_of: date) -> dict[int, Decimal]:
        totals = {
            row["account_id"]: row["total"] or Decimal("0.00")
            for row in LedgerPosting.objects.filter(
                account_id__in=account_ids, transaction__transaction_date__lte=as_of
            )
            .values("account_id")
            .annotate(total=Sum("amount"))
            .order_by()
        }
        return {
            account.id: account.opening_balance
            + totals.get(account.id, Decimal("0.00"))
            for account in accounts
        }

    opening = balance_as_of(start_date - timedelta(days=1))
    closing = balance_as_of(end_date)

    convert = _Converter(budget_file, end_date)
    rows = []
    for account in accounts:
        currency_code = account.effective_currency_code
        converted_closing = convert(closing[account.id], currency_code)
        rows.append(
            {
                "account_id": account.id,
                "name": account.name,
                "type": account.type,
                "is_archived": account.is_archived,
                "currency_code": currency_code,
                "opening_balance": str(opening[account.id]),
                "closing_balance": str(closing[account.id]),
                "converted_closing_balance": (
                    str(converted_closing) if converted_closing is not None else None
                ),
                "income": str(flows[account.id]["income"]),
                "expenses": str(flows[account.id]["expenses"]),
                "transfers_in": str(transfers[account.id]["in"]),
                "transfers_out": str(transfers[account.id]["out"]),
                "net_change": str(closing[account.id] - opening[account.id]),
                "transaction_count": len(tx_ids[account.id]),
                "trend": [
                    {
                        "year": year,
                        "month": month,
                        "income": str(values["income"]),
                        "expenses": str(values["expenses"]),
                    }
                    for (acc_id, year, month), values in sorted(trend.items())
                    if acc_id == account.id
                ],
            }
        )

    return {
        "type": SavedReport.TYPE_ACCOUNT_SUMMARY,
        "start_date": start_date.isoformat(),
        "end_date": end_date.isoformat(),
        "currency_code": budget_file.currency_code,
        "filters": filters.as_dict(),
        "missing_rate": convert.missing_rate,
        "accounts": rows,
    }


_NO_FILTERS = _ReportFilters(
    kind=None,
    account_ids=[],
    category_ids=[],
    subcategory_ids=[],
    tag_ids=[],
    tags_match="any",
)


def _report_date(value, field_name):
    """Parse a report date, turning malformed input into a clear ValueError."""
    try:
        return date.fromisoformat(value)
    except (TypeError, ValueError) as exc:
        raise ValueError(f"{field_name} must be a date in YYYY-MM-DD format.") from exc


def run_report(budget_file: BudgetFile, payload: dict):  # noqa: C901 - report_type dispatch
    report_type = payload.get("report_type", SavedReport.TYPE_CUSTOM)

    start_date_value = payload.get("start_date")
    end_date_value = payload.get("end_date")
    today = timezone.now().date()

    if start_date_value:
        start_date = _report_date(start_date_value, "start_date")
    else:
        start_date = date(today.year, today.month, 1)

    if end_date_value:
        end_date = _report_date(end_date_value, "end_date")
    else:
        end_date = today

    if report_type == SavedReport.TYPE_NET_WORTH:
        as_of = (
            _report_date(payload.get("as_of"), "as_of")
            if payload.get("as_of")
            else end_date
        )
        return compute_net_worth(budget_file, as_of)

    if start_date > end_date:
        raise ValueError("start_date must be on or before end_date.")

    if report_type == SavedReport.TYPE_CASH_FLOW:
        # kind is meaningless for a report that is income *and* expenses.
        filters = _report_filters(budget_file, {**payload, "kind": None})
        return compute_cash_flow(budget_file, start_date, end_date, filters)

    if report_type == SavedReport.TYPE_SPENDING:
        filters = _report_filters(budget_file, {**payload, "kind": None})
        return compute_spending_trends(budget_file, start_date, end_date, filters)

    if report_type == SavedReport.TYPE_CATEGORY_BREAKDOWN:
        filters = _report_filters(
            budget_file, payload, default_kind=Category.KIND_EXPENSE
        )
        return compute_category_breakdown(budget_file, start_date, end_date, filters)

    if report_type == SavedReport.TYPE_TAG_SPENDING:
        filters = _report_filters(
            budget_file, payload, default_kind=Category.KIND_EXPENSE
        )
        return compute_tag_spending(budget_file, start_date, end_date, filters)

    if report_type == SavedReport.TYPE_ACCOUNT_SUMMARY:
        filters = _report_filters(budget_file, payload)
        return compute_account_summary(budget_file, start_date, end_date, filters)

    if report_type == "monthly_cash_flow":
        return compute_monthly_cash_flow(budget_file, start_date, end_date)

    if report_type == SavedReport.TYPE_NET_WORTH_SERIES:
        # Pass through None when the caller didn't supply a date, so this
        # report's own trailing-12-month default applies instead of the
        # generic month-to-date default every other branch above uses.
        return compute_net_worth_series(
            budget_file,
            start_date if start_date_value else None,
            end_date if end_date_value else None,
        )

    if report_type == SavedReport.TYPE_CASH_FLOW_SANKEY:
        top_n = payload.get("top_n", 8)
        return compute_cash_flow_sankey(budget_file, start_date, end_date, top_n=top_n)

    if report_type == SavedReport.TYPE_SUBSCRIPTIONS:
        # Detection wants the whole ledger's history, not the ad-hoc
        # start/end window every other branch above defaults to - a
        # subscription's regularity can only be seen across many months.
        return compute_subscriptions(budget_file)

    if report_type == SavedReport.TYPE_DEBT_PAYOFF:
        strategy = payload.get("strategy", "avalanche")
        if strategy not in ("snowball", "avalanche"):
            raise ValueError("strategy must be 'snowball' or 'avalanche'.")
        raw_extra = payload.get("extra_payment", "0")
        try:
            extra_payment = Decimal(str(raw_extra))
        except InvalidOperation as exc:
            raise ValueError("extra_payment must be a number.") from exc
        if extra_payment < 0:
            raise ValueError("extra_payment cannot be negative.")
        return compute_debt_payoff_projection(
            budget_file, strategy=strategy, extra_payment=extra_payment
        )

    group_by = payload.get("group_by", "category")
    queryset = _filtered_category_legs(
        budget_file, start_date, end_date, _report_filters(budget_file, payload)
    )

    if group_by == "month":
        rows = (
            queryset.annotate(year=ExtractYear("transaction__transaction_date"))
            .annotate(month=ExtractMonth("transaction__transaction_date"))
            .values("year", "month")
            .annotate(total=Sum("amount"))
            .order_by("year", "month")
        )
        return {
            "type": "custom",
            "group_by": "month",
            "rows": [
                {
                    "year": row["year"],
                    "month": row["month"],
                    "amount": str(row["total"] or Decimal("0.00")),
                }
                for row in rows
            ],
        }

    rows = (
        queryset.values("category__id", "category__name")
        .annotate(total=Sum("amount"))
        .order_by("category__name")
    )
    return {
        "type": "custom",
        "group_by": "category",
        "rows": [
            {
                "category_id": row["category__id"],
                "category": row["category__name"],
                "amount": str(row["total"] or Decimal("0.00")),
            }
            for row in rows
        ],
    }


def build_envelope_snapshot(budget_file: BudgetFile, year: int, month: int):
    budget_month = BudgetMonth.objects.get(
        budget_file=budget_file, year=year, month=month
    )
    start_date, end_date = month_bounds(year, month)

    assigned_total = budget_month.assignments.aggregate(
        total=Sum("assigned_amount")
    ).get("total") or Decimal("0.00")

    cash_account_types = {
        Account.TYPE_CHECKING,
        Account.TYPE_SAVINGS,
        Account.TYPE_CASH,
    }
    cash_accounts = budget_file.accounts.filter(type__in=cash_account_types)
    account_ids = list(cash_accounts.values_list("id", flat=True))
    cash_delta = LedgerPosting.objects.filter(
        account_id__in=account_ids,
        transaction__transaction_date__lte=end_date,
    ).aggregate(total=Sum("amount")).get("total") or Decimal("0.00")
    opening = cash_accounts.aggregate(total=Sum("opening_balance")).get(
        "total"
    ) or Decimal("0.00")
    cash_on_hand = opening + cash_delta

    spent_by_category = {
        row["category_id"]: row["total"] or Decimal("0.00")
        for row in LedgerPosting.objects.filter(
            transaction__budget_file=budget_file,
            transaction__transaction_date__gte=start_date,
            transaction__transaction_date__lte=end_date,
            category__kind=Category.KIND_EXPENSE,
        )
        .values("category_id")
        .annotate(total=Sum("amount"))
    }

    assignments = []
    overspent_total = Decimal("0.00")
    for item in budget_month.assignments.select_related("category"):
        assigned = item.assigned_amount + item.carryover_amount
        spent = spent_by_category.get(item.category_id, Decimal("0.00"))
        remaining = assigned - spent
        overspent = abs(remaining) if remaining < 0 else Decimal("0.00")
        overspent_total += overspent
        assignments.append(
            {
                "category_id": item.category_id,
                "category": item.category.name,
                "assigned": str(item.assigned_amount),
                "carryover": str(item.carryover_amount),
                "spent": str(spent),
                "remaining": str(remaining),
                "overspent": str(overspent),
                "goal_type": item.goal_type,
                "goal_value": str(item.goal_value)
                if item.goal_value is not None
                else None,
                "priority": item.priority,
            }
        )

    available_to_budget = cash_on_hand - assigned_total - overspent_total

    return {
        "budget_month_id": budget_month.id,
        "year": year,
        "month": month,
        "cash_on_hand": str(cash_on_hand),
        "assigned_total": str(assigned_total),
        "overspent_total": str(overspent_total),
        "available_to_budget": str(available_to_budget),
        "assignments": assignments,
    }


def copy_budget_month_from_previous(budget_month: BudgetMonth):
    current_date = date(budget_month.year, budget_month.month, 1)
    previous_date = current_date - timedelta(days=1)
    previous = BudgetMonth.objects.filter(
        budget_file=budget_month.budget_file,
        year=previous_date.year,
        month=previous_date.month,
    ).first()
    if not previous:
        return 0

    created = 0
    for item in previous.assignments.all():
        _, was_created = EnvelopeAssignment.objects.update_or_create(
            budget_month=budget_month,
            category=item.category,
            defaults={
                "assigned_amount": item.assigned_amount,
                "carryover_amount": item.carryover_amount,
                "goal_type": item.goal_type,
                "goal_value": item.goal_value,
                "goal_date": item.goal_date,
                "goal_schedule": item.goal_schedule,
                "priority": item.priority,
                "notes_md": item.notes_md,
            },
        )
        if was_created:
            created += 1
    return created


def zero_budget_month(budget_month: BudgetMonth):
    return budget_month.assignments.update(assigned_amount=Decimal("0.00"))


def apply_three_month_average(budget_month: BudgetMonth):
    anchor = date(budget_month.year, budget_month.month, 1)
    periods = []
    for offset in [1, 2, 3]:
        d = anchor - timedelta(days=offset * 31)
        periods.append((d.year, d.month))

    changed = 0
    for assignment in budget_month.assignments.select_related("category"):
        totals = LedgerPosting.objects.filter(
            transaction__budget_file=budget_month.budget_file,
            transaction__transaction_date__year__in=[x[0] for x in periods],
            transaction__transaction_date__month__in=[x[1] for x in periods],
            category=assignment.category,
        ).aggregate(total=Sum("amount"))
        total = totals.get("total") or Decimal("0.00")
        avg = total / Decimal("3")
        assignment.assigned_amount = abs(avg.quantize(Decimal("0.01")))
        assignment.save(update_fields=["assigned_amount", "updated_at"])
        changed += 1
    return changed


def _normalize_rows_for_export(queryset):
    rows = []
    for ledger_tx in queryset:
        # Read through the prefetch cache - .values_list()/.order_by() would
        # each issue a fresh query per transaction.
        tag_names = ", ".join(sorted(tag.name for tag in ledger_tx.tags.all()))
        postings = sorted(ledger_tx.postings.all(), key=lambda p: (p.sort_order, p.id))
        for posting in postings:
            rows.append(
                {
                    "transaction_id": str(ledger_tx.id),
                    "transaction_date": ledger_tx.transaction_date.isoformat(),
                    "payee": ledger_tx.payee.name if ledger_tx.payee else "",
                    "memo": ledger_tx.memo,
                    "source_type": ledger_tx.source_type,
                    "cleared": str(ledger_tx.cleared).lower(),
                    "imported": str(ledger_tx.imported).lower(),
                    "match_key": ledger_tx.match_key,
                    "tags": tag_names,
                    "posting_amount": str(posting.amount),
                    "posting_memo": posting.memo,
                    "account": posting.account.name if posting.account else "",
                    "category": posting.category.name if posting.category else "",
                    "subcategory": (
                        posting.subcategory.name if posting.subcategory else ""
                    ),
                }
            )
    return rows


def _csv_content(rows: list[dict]):
    if not rows:
        return ""
    output = io.StringIO()
    writer = csv.DictWriter(output, fieldnames=list(rows[0].keys()))
    writer.writeheader()
    writer.writerows(rows)
    return output.getvalue()


def _xlsx_col_name(idx: int):
    name = ""
    while idx > 0:
        idx, rem = divmod(idx - 1, 26)
        name = chr(65 + rem) + name
    return name


def _xlsx_sheet_xml(headers: list[str], rows: list[list[str]]):
    all_rows = [headers, *rows]
    lines = [
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
        '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">',
        "<sheetData>",
    ]

    for row_index, row in enumerate(all_rows, start=1):
        lines.append(f'<row r="{row_index}">')
        for col_index, value in enumerate(row, start=1):
            cell_ref = f"{_xlsx_col_name(col_index)}{row_index}"
            escaped = xml_escape(str(value or ""))
            lines.append(
                f'<c r="{cell_ref}" t="inlineStr"><is><t>{escaped}</t></is></c>'
            )
        lines.append("</row>")

    lines.extend(["</sheetData>", "</worksheet>"])
    return "".join(lines)


def _xlsx_content(rows: list[dict]):
    headers = list(rows[0].keys()) if rows else ["no_data"]
    values = [list(r.values()) for r in rows] if rows else [["no data"]]

    content_types = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
        '<Default Extension="xml" ContentType="application/xml"/>'
        '<Override PartName="/xl/workbook.xml" '
        'ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
        '<Override PartName="/xl/worksheets/sheet1.xml" '
        'ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'
        '<Override PartName="/xl/styles.xml" '
        'ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>'
        "</Types>"
    )
    rels = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        '<Relationship Id="rId1" '
        'Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" '
        'Target="xl/workbook.xml"/>'
        "</Relationships>"
    )
    workbook = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" '
        'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
        '<sheets><sheet name="Export" sheetId="1" r:id="rId1"/></sheets>'
        "</workbook>"
    )
    workbook_rels = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        '<Relationship Id="rId1" '
        'Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" '
        'Target="worksheets/sheet1.xml"/>'
        '<Relationship Id="rId2" '
        'Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" '
        'Target="styles.xml"/>'
        "</Relationships>"
    )
    styles = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
        '<fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts>'
        '<fills count="1"><fill><patternFill patternType="none"/></fill></fills>'
        '<borders count="1"><border/></borders>'
        '<cellStyleXfs count="1"><xf/></cellStyleXfs>'
        '<cellXfs count="1"><xf xfId="0"/></cellXfs>'
        "</styleSheet>"
    )

    sheet = _xlsx_sheet_xml(headers, values)

    bytes_io = io.BytesIO()
    with zipfile.ZipFile(bytes_io, mode="w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("[Content_Types].xml", content_types)
        zf.writestr("_rels/.rels", rels)
        zf.writestr("xl/workbook.xml", workbook)
        zf.writestr("xl/_rels/workbook.xml.rels", workbook_rels)
        zf.writestr("xl/styles.xml", styles)
        zf.writestr("xl/worksheets/sheet1.xml", sheet)

    return bytes_io.getvalue()


def run_export_job(export_job: ExportJob):
    export_job.status = ExportJob.STATUS_RUNNING
    export_job.save(update_fields=["status", "updated_at"])

    try:
        queryset = (
            LedgerTransaction.objects.filter(budget_file=export_job.budget_file)
            .select_related("payee")
            .prefetch_related(
                "postings__account",
                "postings__category",
                "postings__subcategory",
                "tags",
            )
        )

        start_date = export_job.filters.get("start_date")
        end_date = export_job.filters.get("end_date")
        if start_date:
            queryset = queryset.filter(
                transaction_date__gte=date.fromisoformat(start_date)
            )
        if end_date:
            queryset = queryset.filter(
                transaction_date__lte=date.fromisoformat(end_date)
            )

        rows = _normalize_rows_for_export(queryset)
        timestamp = timezone.now().strftime("%Y%m%d-%H%M%S")

        if export_job.format == ExportJob.FORMAT_JSON:
            export_job.content_text = json.dumps(rows, indent=2)
            export_job.file_name = f"fintrack-export-{timestamp}.json"
        elif export_job.format == ExportJob.FORMAT_CSV:
            export_job.content_text = _csv_content(rows)
            export_job.file_name = f"fintrack-export-{timestamp}.csv"
        else:
            payload = _xlsx_content(rows)
            export_job.set_binary_content(payload)
            export_job.file_name = f"fintrack-export-{timestamp}.xlsx"

        export_job.status = ExportJob.STATUS_COMPLETED
        export_job.completed_at = timezone.now()
        export_job.error_message = ""
    except Exception as exc:  # pragma: no cover - defensive status update path
        export_job.status = ExportJob.STATUS_FAILED
        export_job.error_message = str(exc)

    export_job.save(
        update_fields=[
            "status",
            "content_text",
            "content_b64",
            "file_name",
            "completed_at",
            "error_message",
            "updated_at",
        ]
    )
    return export_job


def decode_export_job_content(export_job: ExportJob):
    if export_job.format == ExportJob.FORMAT_XLSX:
        return base64.b64decode(export_job.content_b64.encode("ascii"))
    return export_job.content_text.encode("utf-8")


def transaction_matches_rule(
    ledger_transaction: LedgerTransaction, rule: TransactionRule
):
    if not rule.is_active:
        return False

    conditions = rule.conditions or {}
    memo_contains = conditions.get("memo_contains")
    if (
        memo_contains
        and memo_contains.lower() not in (ledger_transaction.memo or "").lower()
    ):
        return False

    payee_contains = conditions.get("payee_contains")
    payee_name = ledger_transaction.payee.name if ledger_transaction.payee else ""
    if payee_contains and payee_contains.lower() not in payee_name.lower():
        return False

    min_abs_amount = conditions.get("min_abs_amount")
    if min_abs_amount is not None:
        account_total = ledger_transaction.postings.filter(
            account__isnull=False
        ).aggregate(total=Sum("amount")).get("total") or Decimal("0.00")
        if abs(account_total) < Decimal(str(min_abs_amount)):
            return False

    return True


def apply_rules(ledger_transaction: LedgerTransaction):
    rules = TransactionRule.objects.filter(
        budget_file=ledger_transaction.budget_file,
        is_active=True,
    ).order_by("priority", "id")

    applied_rules = []

    for rule in rules:
        if not transaction_matches_rule(ledger_transaction, rule):
            continue

        actions = rule.actions or {}
        if actions.get("append_memo"):
            suffix = str(actions["append_memo"])
            ledger_transaction.memo = f"{ledger_transaction.memo} {suffix}".strip()

        if "cleared" in actions:
            ledger_transaction.cleared = bool(actions["cleared"])

        if "imported" in actions:
            ledger_transaction.imported = bool(actions["imported"])

        tag_ids = actions.get("tag_ids", [])
        if tag_ids:
            tags = Tag.objects.filter(
                id__in=tag_ids, budget_file=ledger_transaction.budget_file
            )
            if tags.exists():
                ledger_transaction.tags.add(*tags)

        applied_rules.append(rule.id)

    if applied_rules:
        ledger_transaction.source_type = LedgerTransaction.SOURCE_RULE
        ledger_transaction.save(
            update_fields=["memo", "cleared", "imported", "source_type", "updated_at"]
        )
        TransactionEvent.objects.create(
            budget_file=ledger_transaction.budget_file,
            transaction=ledger_transaction,
            operation=TransactionEvent.OP_UPDATE,
            payload={"applied_rules": applied_rules},
        )

    return applied_rules


def _infer_next_date(schedule: ScheduledTransaction):
    base = schedule.next_run_date
    interval = max(schedule.interval, 1)

    if schedule.frequency == ScheduledTransaction.FREQ_DAILY:
        return base + timedelta(days=interval)
    if schedule.frequency == ScheduledTransaction.FREQ_WEEKLY:
        return base + timedelta(weeks=interval)
    if schedule.frequency == ScheduledTransaction.FREQ_YEARLY:
        return date(base.year + interval, base.month, base.day)

    month = base.month - 1 + interval
    year = base.year + month // 12
    month = month % 12 + 1
    day = min(base.day, 28)
    return date(year, month, day)


def _validate_postings_balance(postings: list[dict]):
    total = Decimal("0.00")
    for posting in postings:
        total += Decimal(str(posting["amount"]))
    return total == Decimal("0.00")


def _validate_template_posting_targets(budget_file, postings: list[dict]):
    """Ensure every account/category id in a template belongs to this budget file.

    The template is user-supplied JSON that is later passed straight to
    LedgerPosting.objects.create(account_id=..., category_id=...). Without this
    check a user could point a posting at another tenant's account or category.
    """
    account_ids = {
        p.get("account_id") for p in postings if p.get("account_id") is not None
    }
    category_ids = {
        p.get("category_id") for p in postings if p.get("category_id") is not None
    }
    for posting in postings:
        subcategory_id = posting.get("subcategory_id")
        if subcategory_id is None:
            continue
        if not Subcategory.objects.filter(
            budget_file=budget_file,
            id=subcategory_id,
            category_id=posting.get("category_id"),
        ).exists():
            raise ValueError(
                f"Unknown subcategory id {subcategory_id} for this posting's category."
            )

    if account_ids:
        owned = set(
            Account.objects.filter(
                budget_file=budget_file, id__in=account_ids
            ).values_list("id", flat=True)
        )
        unknown = account_ids - owned
        if unknown:
            raise ValueError(
                f"Unknown account ids for this budget file: {sorted(unknown)}"
            )

    if category_ids:
        owned = set(
            Category.objects.filter(
                budget_file=budget_file, id__in=category_ids
            ).values_list("id", flat=True)
        )
        unknown = category_ids - owned
        if unknown:
            raise ValueError(
                f"Unknown category ids for this budget file: {sorted(unknown)}"
            )


def materialize_scheduled_transaction(schedule: ScheduledTransaction):
    template = schedule.transaction_template or {}
    postings = template.get("postings", [])
    if not postings or not _validate_postings_balance(postings):
        raise ValueError("Scheduled transaction template postings must be balanced")

    _validate_template_posting_targets(schedule.budget_file, postings)

    with transaction.atomic():
        ledger_tx = LedgerTransaction.objects.create(
            budget_file=schedule.budget_file,
            transaction_date=schedule.next_run_date,
            memo=template.get("memo", schedule.name),
            source_type=LedgerTransaction.SOURCE_SCHEDULED,
            cleared=bool(template.get("cleared", False)),
            imported=False,
            transfer_group=uuid.uuid4() if template.get("is_transfer") else None,
        )

        for idx, item in enumerate(postings):
            LedgerPosting.objects.create(
                transaction=ledger_tx,
                account_id=item.get("account_id"),
                category_id=item.get("category_id"),
                subcategory_id=item.get("subcategory_id"),
                amount=Decimal(str(item["amount"])),
                memo=item.get("memo", ""),
                sort_order=idx,
            )

        tag_ids = template.get("tag_ids") or []
        if tag_ids:
            ledger_tx.tags.set(
                Tag.objects.filter(budget_file=schedule.budget_file, id__in=tag_ids)
            )

        TransactionEvent.objects.create(
            budget_file=schedule.budget_file,
            transaction=ledger_tx,
            operation=TransactionEvent.OP_CREATE,
            payload={"scheduled_transaction_id": schedule.id},
        )

        schedule.last_run_at = timezone.now()
        schedule.next_run_date = _infer_next_date(schedule)
        schedule.save(update_fields=["last_run_at", "next_run_date", "updated_at"])

    return ledger_tx


def materialize_due_scheduled_transactions(
    queryset, *, run_date=None, on_error="raise"
):
    """Materialize every active schedule in `queryset` whose next_run_date is due.

    Shared by the on-demand `run-due` API action and the unattended Celery
    beat task (`materialize_due_scheduled_transactions_task`, scheduled via
    CELERY_BEAT_SCHEDULE in app/settings/base.py) - both need the exact same
    "find what's due, materialize it, advance next_run_date" logic, just with
    different error handling:

    - on_error="raise" (the API action): stop at the first schedule that
      fails to materialize and raise ValueError naming it, so a user editing
      a malformed template finds out immediately. Schedules materialized
      earlier in the same call stay committed - materialize_scheduled_transaction
      is atomic per-schedule, so a later failure never rolls an earlier
      success back.
    - on_error="skip" (the beat task): log the failure and keep going. This
      task runs across every tenant in one pass; one budget file's broken
      template must never stop everyone else's rent from posting.

    Returns (created_transaction_ids, errors), where errors is a list of
    (schedule_id, message) tuples - always empty when on_error="raise", since
    an error there is raised instead of collected.
    """
    run_date = run_date or timezone.now().date()
    due_items = queryset.filter(is_active=True, next_run_date__lte=run_date)

    created_ids = []
    errors = []
    for schedule in due_items:
        try:
            ledger_tx = materialize_scheduled_transaction(schedule)
        except ValueError as exc:
            message = f"Scheduled transaction {schedule.id}: {exc}"
            if on_error == "raise":
                raise ValueError(message) from exc
            logger.warning(message)
            errors.append((schedule.id, message))
            continue
        created_ids.append(ledger_tx.id)

    return created_ids, errors


def create_backup_bundle(
    budget_file: BudgetFile,
    requested_by,
    *,
    ciphertext: str,
    salt: str,
    nonce: str,
    metadata: dict,
    encryption_algorithm: str = "AES-GCM",
    key_derivation: str = "PBKDF2",
):
    return EncryptedBackupBundle.objects.create(
        budget_file=budget_file,
        requested_by=requested_by,
        ciphertext=ciphertext,
        salt=salt,
        nonce=nonce,
        metadata=metadata or {},
        encryption_algorithm=encryption_algorithm,
        key_derivation=key_derivation,
    )


def _parse_csv_rows(payload: str):
    if not payload.strip():
        return []

    reader = csv.DictReader(io.StringIO(payload))
    rows = []
    for row in reader:
        dt = row.get("date") or row.get("transaction_date")
        if not dt:
            continue
        amount = Decimal(str(row.get("amount", "0")).replace(",", ""))
        rows.append(
            ImportedRow(
                transaction_date=date.fromisoformat(dt),
                payee=(row.get("payee") or row.get("title") or "").strip(),
                memo=(row.get("memo") or "").strip(),
                amount=amount,
            )
        )
    return rows


def _normalize_date(value: str):
    raw = (value or "").strip()
    if not raw:
        return None

    for fmt in ("%Y-%m-%d", "%m/%d/%Y", "%d/%m/%Y", "%Y/%m/%d"):
        try:
            return date.fromisoformat(datetime.strptime(raw, fmt).date().isoformat())
        except Exception:
            continue
    try:
        return date.fromisoformat(raw)
    except Exception:
        return None


def _normalize_amount(value: str | Decimal | float | int):
    text = str(value or "0").strip()
    text = text.replace(",", "")
    if text.startswith("(") and text.endswith(")"):
        text = f"-{text[1:-1]}"
    return Decimal(text or "0")


def _parse_ynab_rows(payload: str):
    reader = csv.DictReader(io.StringIO(payload))
    rows = []
    for row in reader:
        dt = _normalize_date(row.get("Date", "") or row.get("date", ""))
        if not dt:
            continue

        inflow = _normalize_amount(row.get("Inflow", "0") or row.get("inflow", "0"))
        outflow = _normalize_amount(row.get("Outflow", "0") or row.get("outflow", "0"))
        amount = inflow - outflow

        payee = (
            row.get("Payee")
            or row.get("payee")
            or row.get("Name")
            or row.get("name")
            or ""
        ).strip()
        memo = (row.get("Memo") or row.get("memo") or "").strip()

        rows.append(
            ImportedRow(
                transaction_date=dt,
                payee=payee,
                memo=memo,
                amount=amount,
            )
        )
    return rows


def _parse_firefly3_rows(payload: str):
    """Firefly III's own CSV export (Settings -> Export data -> CSV, one file
    per account or all accounts together). See docs/migrating.md - column
    names are matched case-insensitively so a re-ordered or partially-trimmed
    export still parses. `type` (withdrawal/deposit/transfer) decides sign
    and which side of the transaction is the payee; anything else falls back
    to whichever of source/destination is present.
    """
    reader = csv.DictReader(io.StringIO(payload))
    rows = []
    for raw_row in reader:
        row = {(k or "").strip().lower(): (v or "") for k, v in raw_row.items()}
        dt = _normalize_date(row.get("date", ""))
        if not dt:
            continue

        amount = _normalize_amount(row.get("amount", "0"))
        tx_type = row.get("type", "").strip().lower()
        source = row.get("source_name", "").strip()
        destination = row.get("destination_name", "").strip()
        if tx_type == "withdrawal":
            amount = -abs(amount)
            payee = destination
        elif tx_type == "deposit":
            amount = abs(amount)
            payee = source
        else:
            payee = destination or source

        memo = " - ".join(
            part.strip()
            for part in (row.get("description", ""), row.get("notes", ""))
            if part.strip()
        )
        rows.append(
            ImportedRow(transaction_date=dt, payee=payee, memo=memo, amount=amount)
        )
    return rows


def _parse_actual_rows(payload: str):
    """Actual Budget's per-account register export (open the account, the
    toolbar's Export action). See docs/migrating.md. Columns are matched
    case-insensitively (Date/Payee/Notes/Category/Amount); `notes` falls back
    to `memo` for exports from older Actual versions that used that header.
    """
    reader = csv.DictReader(io.StringIO(payload))
    rows = []
    for raw_row in reader:
        row = {(k or "").strip().lower(): (v or "") for k, v in raw_row.items()}
        dt = _normalize_date(row.get("date", ""))
        if not dt:
            continue

        amount = _normalize_amount(row.get("amount", "0"))
        payee = row.get("payee", "").strip()
        memo = (row.get("notes") or row.get("memo") or "").strip()
        rows.append(
            ImportedRow(transaction_date=dt, payee=payee, memo=memo, amount=amount)
        )
    return rows


def _parse_qif_rows(payload: str):
    rows = []
    current = {}

    def flush_entry(entry):
        dt = _normalize_date(entry.get("D", ""))
        amount_raw = entry.get("T", "")
        if not dt or not amount_raw:
            return
        rows.append(
            ImportedRow(
                transaction_date=dt,
                payee=entry.get("P", "").strip(),
                memo=entry.get("M", "").strip(),
                amount=_normalize_amount(amount_raw),
            )
        )

    for line in payload.splitlines():
        line = line.strip()
        if not line or line.startswith("!Type:"):
            continue
        if line == "^":
            flush_entry(current)
            current = {}
            continue
        key, value = line[0], line[1:]
        current[key] = value

    if current:
        flush_entry(current)
    return rows


def _find_text_with_suffix(node: ET.Element, suffix: str):
    for child in node.iter():
        tag = child.tag.split("}", 1)[-1]
        if tag == suffix and child.text:
            return child.text.strip()
    return ""


def _parse_camt053_rows(payload: str):
    rows = []
    try:
        root = ET.fromstring(payload)
    except ET.ParseError:
        return rows

    for entry in root.findall(".//{*}Ntry"):
        amount_text = _find_text_with_suffix(entry, "Amt")
        date_text = _find_text_with_suffix(entry, "Dt") or _find_text_with_suffix(
            entry, "DtTm"
        )
        if not amount_text or not date_text:
            continue

        dt = _normalize_date(date_text[:10])
        if not dt:
            continue

        cdt_dbt = _find_text_with_suffix(entry, "CdtDbtInd").upper()
        amount = _normalize_amount(amount_text)
        if cdt_dbt == "DBIT":
            amount = -abs(amount)
        elif cdt_dbt == "CRDT":
            amount = abs(amount)

        payee = (
            _find_text_with_suffix(entry, "Nm")
            or _find_text_with_suffix(entry, "MsgId")
            or "CAMT Entry"
        )
        memo = _find_text_with_suffix(entry, "Ustrd")
        rows.append(
            ImportedRow(
                transaction_date=dt,
                payee=payee,
                memo=memo,
                amount=amount,
            )
        )

    return rows


def _extract_ofx_tag(text: str, tag: str):
    marker = f"<{tag}>"
    if marker not in text:
        return ""
    return text.split(marker, 1)[1].split("\n", 1)[0].strip().split("<", 1)[0]


def _parse_ofx_like_rows(payload: str):
    rows = []
    for block in payload.split("<STMTTRN>"):
        if "<TRNAMT>" not in block:
            continue
        date_raw = _extract_ofx_tag(block, "DTPOSTED")
        amount_raw = _extract_ofx_tag(block, "TRNAMT")
        payee = _extract_ofx_tag(block, "NAME")
        memo = _extract_ofx_tag(block, "MEMO")
        if not date_raw or not amount_raw:
            continue

        ymd = date_raw[:8]
        rows.append(
            ImportedRow(
                transaction_date=date(int(ymd[:4]), int(ymd[4:6]), int(ymd[6:8])),
                payee=payee,
                memo=memo,
                amount=Decimal(amount_raw),
            )
        )
    return rows


def parse_import_rows(import_job: ImportJob):
    fmt = import_job.format
    payload = import_job.source_payload or ""
    if fmt == ImportJob.FORMAT_CSV:
        return _parse_csv_rows(payload)
    if fmt in {ImportJob.FORMAT_OFX, ImportJob.FORMAT_QFX}:
        return _parse_ofx_like_rows(payload)
    if fmt == ImportJob.FORMAT_QIF:
        return _parse_qif_rows(payload)
    if fmt == ImportJob.FORMAT_CAMT053:
        return _parse_camt053_rows(payload)
    if fmt in {ImportJob.FORMAT_YNAB4, ImportJob.FORMAT_NYNAB}:
        return _parse_ynab_rows(payload)
    if fmt == ImportJob.FORMAT_FIREFLY3:
        return _parse_firefly3_rows(payload)
    if fmt == ImportJob.FORMAT_ACTUAL:
        return _parse_actual_rows(payload)
    return []


def preview_import_job(import_job: ImportJob):
    rows = parse_import_rows(import_job)
    summary = {
        "format": import_job.format,
        "detected_rows": len(rows),
        "sample": [
            {
                "date": row.transaction_date.isoformat(),
                "payee": row.payee,
                "memo": row.memo,
                "amount": str(row.amount),
            }
            for row in rows[:10]
        ],
        "unsupported": False,
    }
    import_job.preview_summary = summary
    import_job.status = ImportJob.STATUS_PREVIEWED
    import_job.save(update_fields=["preview_summary", "status", "updated_at"])
    return summary


def _default_import_account(budget_file: BudgetFile):
    account = budget_file.accounts.filter(is_archived=False).order_by("id").first()
    if account:
        return account
    return Account.objects.create(
        budget_file=budget_file,
        name="Imported Cash",
        currency_code=budget_file.currency_code,
        type=Account.TYPE_CHECKING,
        opening_balance=Decimal("0.00"),
    )


def _import_category_for_amount(budget_file: BudgetFile, amount: Decimal):
    if amount >= 0:
        name = "Imported Income"
        kind = Category.KIND_INCOME
    else:
        name = "Imported Expense"
        kind = Category.KIND_EXPENSE

    category, _ = Category.objects.get_or_create(
        budget_file=budget_file,
        name=name,
        defaults={"kind": kind},
    )
    return category


def execute_import_job(import_job: ImportJob):
    rows = parse_import_rows(import_job)
    account = _default_import_account(import_job.budget_file)
    created = 0
    skipped = 0

    import_job.status = ImportJob.STATUS_IMPORTING
    import_job.save(update_fields=["status", "updated_at"])

    with transaction.atomic():
        for row in rows:
            match_key = f"{row.transaction_date.isoformat()}|{row.amount}|{row.payee}|{row.memo}".strip()
            if LedgerTransaction.objects.filter(
                budget_file=import_job.budget_file,
                match_key=match_key,
            ).exists():
                skipped += 1
                continue

            category = _import_category_for_amount(import_job.budget_file, row.amount)
            payee_obj = None
            if row.payee:
                payee_obj = import_job.budget_file.payees.filter(name=row.payee).first()
                if not payee_obj:
                    payee_obj = import_job.budget_file.payees.create(name=row.payee)

            tx = LedgerTransaction.objects.create(
                budget_file=import_job.budget_file,
                transaction_date=row.transaction_date,
                payee=payee_obj,
                memo=row.memo,
                source_type=LedgerTransaction.SOURCE_IMPORT,
                imported=True,
                match_key=match_key,
            )

            LedgerPosting.objects.bulk_create(
                [
                    LedgerPosting(
                        transaction=tx,
                        account=account,
                        amount=row.amount,
                        sort_order=0,
                    ),
                    LedgerPosting(
                        transaction=tx,
                        category=category,
                        amount=-row.amount,
                        sort_order=1,
                    ),
                ]
            )

            TransactionEvent.objects.create(
                budget_file=import_job.budget_file,
                transaction=tx,
                operation=TransactionEvent.OP_IMPORT,
                payload={"import_job_id": import_job.id},
            )
            created += 1

    import_job.status = ImportJob.STATUS_COMPLETED
    import_job.preview_summary = {
        **(import_job.preview_summary or {}),
        "created": created,
        "skipped_duplicates": skipped,
    }
    import_job.save(update_fields=["status", "preview_summary", "updated_at"])

    return {
        "created": created,
        "skipped_duplicates": skipped,
    }
