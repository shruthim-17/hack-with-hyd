import express from 'express';

/** ShopNest demo app. Wave 0: health only; phoenix-monitoring builds the rest in Wave 1. */
const app = express();
app.disable('x-powered-by');
app.get('/health', (_req, res) => {
  res.json({ status: 'ok', service: 'shopnest', time: new Date().toISOString() });
});

const port = Number(process.env.PORT ?? 4100);
app.listen(port, () => console.log(`[shopnest] listening on :${port}`));
