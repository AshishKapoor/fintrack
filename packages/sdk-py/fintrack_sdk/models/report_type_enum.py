from enum import Enum


class ReportTypeEnum(str, Enum):
    ACCOUNT_SUMMARY = "account_summary"
    CASH_FLOW = "cash_flow"
    CASH_FLOW_SANKEY = "cash_flow_sankey"
    CATEGORY_BREAKDOWN = "category_breakdown"
    CUSTOM = "custom"
    DEBT_PAYOFF = "debt_payoff"
    NET_WORTH = "net_worth"
    NET_WORTH_SERIES = "net_worth_series"
    SPENDING = "spending"
    SUBSCRIPTIONS = "subscriptions"
    TAG_SPENDING = "tag_spending"

    def __str__(self) -> str:
        return str(self.value)
