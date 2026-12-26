// Each market has a separate transformation pipeline, like a warehouse
// materializing one set of daily models per regional storefront.
const markets = [
  'au',
  'at',
  'be',
  'br',
  'ca',
  'ch',
  'de',
  'dk',
  'es',
  'fi',
  'fr',
  'gb',
  'ie',
  'in',
  'it',
  'jp',
  'mx',
  'nl',
  'no',
  'nz',
  'pl',
  'pt',
  'se',
  'us',
];

const schemaSQL = `CREATE TABLE raw.orders (
    order_id BIGINT PRIMARY KEY,
    customer_id BIGINT NOT NULL,
    market CHAR(2) NOT NULL,
    placed_at TIMESTAMP NOT NULL,
    channel VARCHAR(20) NOT NULL,
    status VARCHAR(20) NOT NULL
);
CREATE TABLE raw.order_lines (
    line_id BIGINT PRIMARY KEY,
    order_id BIGINT NOT NULL REFERENCES raw.orders (order_id),
    product_id BIGINT NOT NULL,
    quantity INTEGER NOT NULL,
    unit_price NUMERIC(12, 2) NOT NULL,
    discount NUMERIC(12, 2) NOT NULL
);
CREATE TABLE raw.products (
    product_id BIGINT PRIMARY KEY,
    category VARCHAR(40) NOT NULL,
    unit_cost NUMERIC(12, 2) NOT NULL
);
CREATE TABLE raw.refunds (
    refund_id BIGINT PRIMARY KEY,
    order_id BIGINT NOT NULL REFERENCES raw.orders (order_id),
    amount NUMERIC(12, 2) NOT NULL,
    status VARCHAR(20) NOT NULL
);
CREATE TABLE raw.shipments (
    shipment_id BIGINT PRIMARY KEY,
    order_id BIGINT NOT NULL REFERENCES raw.orders (order_id),
    promised_at TIMESTAMP NOT NULL,
    delivered_at TIMESTAMP,
    freight NUMERIC(12, 2) NOT NULL
);
CREATE TABLE raw.exchange_rates (
    market CHAR(2) NOT NULL,
    rate_day DATE NOT NULL,
    usd_rate NUMERIC(15, 6) NOT NULL,
    PRIMARY KEY (market, rate_day)
);`;

export function marketplace() {
  const files = [];
  function view(name, query) {
    const path = String(files.length + 1).padStart(2, '0') + '_' + name + '.sql';
    files.push({
      name: path,
      path,
      language: 'sql',
      content: `CREATE VIEW mart.${name} AS\n${query};\n`,
    });
  }
  for (const market of markets) {
    view(
      `${market}_orders`,
      `WITH order_totals AS (
    SELECT
        ol.order_id,
        COUNT(DISTINCT ol.product_id) AS products,
        COUNT(DISTINCT p.category) AS categories,
        SUM(ol.quantity) AS units,
        SUM(ol.quantity * ol.unit_price) AS gross_sales,
        SUM(ol.discount) AS discounts,
        SUM(ol.quantity * p.unit_cost) AS product_cost
    FROM raw.order_lines AS ol
    INNER JOIN raw.products AS p ON ol.product_id = p.product_id
    GROUP BY ol.order_id
)
SELECT
    o.order_id,
    o.market,
    CAST(o.placed_at AS DATE) AS order_day,
    o.customer_id,
    o.channel,
    t.products,
    t.categories,
    t.units,
    t.gross_sales,
    t.discounts,
    t.gross_sales - t.discounts AS net_sales,
    t.product_cost,
    ROW_NUMBER() OVER (
        PARTITION BY o.customer_id
        ORDER BY o.placed_at, o.order_id
    ) AS order_number
FROM raw.orders AS o
INNER JOIN order_totals AS t ON o.order_id = t.order_id
WHERE o.market = '${market.toUpperCase()}'
    AND o.status IN ('paid', 'shipped', 'delivered', 'refunded')`
    );

    view(
      `${market}_settlements`,
      `WITH refunds AS (
    SELECT
        r.order_id,
        SUM(r.amount) AS refunded
    FROM raw.refunds AS r
    WHERE r.status = 'posted'
    GROUP BY r.order_id
),
delivery AS (
    SELECT
        s.order_id,
        SUM(s.freight) AS shipping_cost,
        COUNT(*) AS parcels,
        SUM(CASE WHEN s.delivered_at > s.promised_at THEN 1 ELSE 0 END) AS late_parcels,
        COUNT(s.delivered_at) AS delivered_parcels
    FROM raw.shipments AS s
    GROUP BY s.order_id
)
SELECT
    o.market,
    o.order_day,
    o.order_id,
    o.customer_id,
    o.channel,
    o.units,
    o.categories,
    o.order_number,
    COALESCE(d.parcels, 0) AS parcels,
    COALESCE(d.late_parcels, 0) AS late_parcels,
    COALESCE(d.delivered_parcels, 0) AS delivered_parcels,
    o.gross_sales * fx.usd_rate AS gross_usd,
    o.discounts * fx.usd_rate AS discounts_usd,
    o.net_sales * fx.usd_rate AS sales_usd,
    o.product_cost * fx.usd_rate AS cost_usd,
    COALESCE(r.refunded, 0) * fx.usd_rate AS refunds_usd,
    COALESCE(d.shipping_cost, 0) * fx.usd_rate AS shipping_usd
FROM mart.${market}_orders AS o
INNER JOIN raw.exchange_rates AS fx
    ON o.market = fx.market AND o.order_day = fx.rate_day
LEFT JOIN refunds AS r ON o.order_id = r.order_id
LEFT JOIN delivery AS d ON o.order_id = d.order_id`
    );

    view(
      `${market}_daily`,
      `WITH channel_totals AS (
    SELECT
        market,
        order_day,
        channel,
        COUNT(*) AS orders,
        COUNT(DISTINCT customer_id) AS customers,
        SUM(CASE WHEN order_number = 1 THEN 1 ELSE 0 END) AS first_orders,
        SUM(CASE WHEN categories > 1 THEN 1 ELSE 0 END) AS mixed_orders,
        SUM(units) AS units_sold,
        SUM(parcels) AS parcels,
        SUM(delivered_parcels) AS delivered,
        SUM(late_parcels) AS late,
        SUM(gross_usd) AS gross_usd,
        SUM(discounts_usd) AS discounts_usd,
        SUM(sales_usd) AS sales_usd,
        SUM(refunds_usd) AS refunds_usd,
        SUM(cost_usd) AS cost_usd,
        SUM(shipping_usd) AS shipping_usd
    FROM mart.${market}_settlements
    GROUP BY market, order_day, channel
)
SELECT
    market,
    order_day,
    channel,
    orders,
    customers,
    first_orders,
    mixed_orders,
    units_sold,
    parcels,
    delivered,
    late,
    gross_usd,
    discounts_usd,
    refunds_usd,
    shipping_usd,
    sales_usd - refunds_usd AS revenue_usd,
    sales_usd - refunds_usd - cost_usd - shipping_usd AS margin_usd,
    ROUND(sales_usd / NULLIF(orders, 0), 2) AS average_order_usd,
    ROUND(100.0 * refunds_usd / NULLIF(sales_usd, 0), 2) AS refund_pct,
    ROUND(100.0 * late / NULLIF(delivered, 0), 2) AS late_pct
FROM channel_totals`
    );

    view(
      `${market}_scorecard`,
      `WITH trends AS (
    SELECT
        market,
        order_day,
        channel,
        orders,
        customers,
        revenue_usd,
        margin_usd,
        average_order_usd,
        refund_pct,
        late_pct,
        ROUND(100.0 * first_orders / NULLIF(orders, 0), 2) AS acquisition_pct,
        LAG(revenue_usd) OVER (
            PARTITION BY market, channel ORDER BY order_day
        ) AS prior_revenue_usd,
        SUM(revenue_usd) OVER (
            PARTITION BY market, channel ORDER BY order_day
            ROWS BETWEEN 6 PRECEDING AND CURRENT ROW
        ) AS rolling_revenue_usd,
        SUM(margin_usd) OVER (
            PARTITION BY market, channel ORDER BY order_day
            ROWS BETWEEN 6 PRECEDING AND CURRENT ROW
        ) AS rolling_margin_usd
    FROM mart.${market}_daily
)
SELECT
    market,
    order_day,
    channel,
    orders,
    customers,
    revenue_usd,
    margin_usd,
    average_order_usd,
    acquisition_pct,
    refund_pct,
    late_pct,
    rolling_revenue_usd,
    rolling_margin_usd,
    ROUND(100.0 * (revenue_usd - prior_revenue_usd) / NULLIF(prior_revenue_usd, 0), 2) AS growth_pct,
    CASE
        WHEN rolling_margin_usd < 0 THEN 'loss'
        WHEN late_pct >= 10 THEN 'delivery'
        WHEN refund_pct >= 5 THEN 'returns'
        ELSE 'healthy'
    END AS risk_band
FROM trends`
    );
  }
  view(
    'all_markets',
    markets
      .map(
        (market) => `SELECT
    market,
    order_day,
    channel,
    orders,
    customers,
    revenue_usd,
    margin_usd,
    rolling_revenue_usd,
    rolling_margin_usd,
    risk_band
FROM mart.${market}_scorecard`
      )
      .join('\nUNION ALL\n')
  );
  view(
    'market_ranking',
    `SELECT
    market,
    order_day,
    channel,
    orders,
    customers,
    ROUND(revenue_usd, 2) AS daily_revenue_usd,
    ROUND(margin_usd, 2) AS daily_margin_usd,
    ROUND(100.0 * rolling_margin_usd / NULLIF(rolling_revenue_usd, 0), 2) AS margin_pct,
    DENSE_RANK() OVER (
        PARTITION BY order_day, channel ORDER BY rolling_margin_usd DESC
    ) AS margin_rank,
    risk_band
FROM mart.all_markets`
  );
  return {
    name: 'Marketplace XL',
    dialect: 'postgres',
    schemaSQL,
    runMode: 'all',
    templateMode: 'raw',
    files,
  };
}
