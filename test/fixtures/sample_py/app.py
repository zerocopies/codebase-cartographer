import os

from service import OrderService
from utils import format_currency, unused_helper


def main():
    service = OrderService()
    total = service.process_order(3)
    print(format_currency(total))


if __name__ == "__main__":
    main()
