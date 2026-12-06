from enum import Enum


class V1FinanceTransactionsListType(str, Enum):
    EXPENSE = "expense"
    INCOME = "income"

    def __str__(self) -> str:
        return str(self.value)
