/**
 * ShopNest's own in-memory catalogue (the demo service's business data, not Phoenix UI data).
 */

export interface Product {
  sku: string;
  name: string;
  category: string;
  priceCents: number;
  currency: 'USD';
  stock: number;
}

export interface OrderLine {
  sku: string;
  qty: number;
  unitPriceCents: number;
}

export interface Order {
  id: string;
  customerId: string;
  status: 'PLACED' | 'PACKED' | 'SHIPPED' | 'DELIVERED';
  lines: OrderLine[];
  totalCents: number;
  createdAt: string;
}

const PRODUCTS: readonly Product[] = [
  { sku: 'SN-HOME-0142', name: 'Ceramic Pour-Over Coffee Set', category: 'kitchen', priceCents: 4899, currency: 'USD', stock: 132 },
  { sku: 'SN-HOME-0217', name: 'Cast Iron Skillet 12"', category: 'kitchen', priceCents: 3995, currency: 'USD', stock: 87 },
  { sku: 'SN-ELEC-1088', name: 'Wireless Noise-Cancelling Headphones', category: 'electronics', priceCents: 17999, currency: 'USD', stock: 41 },
  { sku: 'SN-ELEC-1123', name: 'USB-C 65W GaN Charger', category: 'electronics', priceCents: 3499, currency: 'USD', stock: 310 },
  { sku: 'SN-ELEC-1201', name: 'Mechanical Keyboard (Brown Switches)', category: 'electronics', priceCents: 8950, currency: 'USD', stock: 64 },
  { sku: 'SN-OUTD-0311', name: 'Insulated Steel Water Bottle 750ml', category: 'outdoor', priceCents: 2799, currency: 'USD', stock: 412 },
  { sku: 'SN-OUTD-0356', name: 'Ultralight Trekking Poles (Pair)', category: 'outdoor', priceCents: 6450, currency: 'USD', stock: 58 },
  { sku: 'SN-APRL-0790', name: 'Merino Wool Crew Socks (3-pack)', category: 'apparel', priceCents: 2400, currency: 'USD', stock: 260 },
  { sku: 'SN-APRL-0815', name: 'Packable Rain Shell Jacket', category: 'apparel', priceCents: 11900, currency: 'USD', stock: 33 },
  { sku: 'SN-BOOK-2041', name: 'Site Reliability Engineering (Paperback)', category: 'books', priceCents: 4299, currency: 'USD', stock: 75 },
  { sku: 'SN-HOME-0388', name: 'Linen Duvet Cover, Queen', category: 'home', priceCents: 12900, currency: 'USD', stock: 22 },
  { sku: 'SN-HOME-0402', name: 'Smart LED Desk Lamp', category: 'home', priceCents: 5900, currency: 'USD', stock: 97 },
];

const line = (sku: string, qty: number): OrderLine => {
  const p = PRODUCTS.find((x) => x.sku === sku);
  return { sku, qty, unitPriceCents: p?.priceCents ?? 0 };
};

function seedOrders(now: number): Order[] {
  const mk = (
    id: string,
    customerId: string,
    status: Order['status'],
    minutesAgo: number,
    lines: OrderLine[],
  ): Order => ({
    id,
    customerId,
    status,
    lines,
    totalCents: lines.reduce((s, l) => s + l.qty * l.unitPriceCents, 0),
    createdAt: new Date(now - minutesAgo * 60_000).toISOString(),
  });
  return [
    mk('ord_8f2k1q', 'cus_41c9e2', 'DELIVERED', 4_320, [line('SN-HOME-0142', 1), line('SN-OUTD-0311', 2)]),
    mk('ord_8f2n7d', 'cus_9a03bb', 'SHIPPED', 1_880, [line('SN-ELEC-1088', 1)]),
    mk('ord_8f3a0z', 'cus_17de55', 'SHIPPED', 960, [line('SN-APRL-0790', 3), line('SN-APRL-0815', 1)]),
    mk('ord_8f3c4m', 'cus_41c9e2', 'PACKED', 212, [line('SN-ELEC-1123', 2)]),
    mk('ord_8f3d9w', 'cus_c2f781', 'PACKED', 95, [line('SN-BOOK-2041', 1), line('SN-HOME-0402', 1)]),
    mk('ord_8f3e1h', 'cus_5b8e10', 'PLACED', 18, [line('SN-ELEC-1201', 1), line('SN-ELEC-1123', 1)]),
    mk('ord_8f3e6t', 'cus_0d47a9', 'PLACED', 6, [line('SN-OUTD-0356', 1), line('SN-OUTD-0311', 1)]),
  ];
}

export class Catalog {
  readonly products: readonly Product[] = PRODUCTS;
  orders: Order[];

  constructor(now = Date.now()) {
    this.orders = seedOrders(now);
  }

  /** Cart used by GET /api/checkout to price a representative basket. */
  sampleCart(): OrderLine[] {
    return [line('SN-HOME-0142', 1), line('SN-ELEC-1123', 1), line('SN-APRL-0790', 2)];
  }
}
