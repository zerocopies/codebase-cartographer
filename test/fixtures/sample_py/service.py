from models import Order
from repo import OrderRepo


class OrderService:
    """Handles order processing."""

    def process_order(self, qty):
        order = Order(qty)
        repo = OrderRepo()
        repo.save(order)
        return self.calculate_total(qty)

    def calculate_total(self, qty):
        return qty * 9.99
