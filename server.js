// =============================================================
// خادم الترحيل (Relay) — الحلقة الوسطى بين الأجهزة الثلاثة
// دوره فقط: استقبال معاملات جديدة من أي جهاز، وتسليمها لبقية الأجهزة
// لا يخزّن أرصدة ولا يحسب شيء، فقط "صندوق بريد" مشترك للمعاملات
// =============================================================
const express = require('express');
const cors = require('cors');
const fs = require('fs');
const path = require('path');

const app = express();
app.use(cors());
app.use(express.json({ limit: '2mb' }));

const DATA_FILE = path.join(__dirname, 'relay-store.json');
const API_KEY = process.env.RELAY_API_KEY || 'change-me'; // غيّرها قبل الرفع

function loadStore() {
  if (!fs.existsSync(DATA_FILE)) return { transactions: [] };
  return JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
}
function saveStore(store) {
  fs.writeFileSync(DATA_FILE, JSON.stringify(store));
}

function checkAuth(req, res, next) {
  if (req.header('x-api-key') !== API_KEY) {
    return res.status(401).json({ error: 'unauthorized' });
  }
  next();
}

// الجهاز يرسل معاملات جديدة لسه ما وصلت للخادم
// body: { device_id, transactions: [ {txn_id, origin_device, account_name, txn_type, amount, currency, note, created_at} ] }
app.post('/push', checkAuth, (req, res) => {
  const { transactions } = req.body;
  if (!Array.isArray(transactions)) {
    return res.status(400).json({ error: 'transactions must be an array' });
  }
  const store = loadStore();
  const existingIds = new Set(store.transactions.map(t => t.txn_id));
  let added = 0;
  for (const t of transactions) {
    if (!existingIds.has(t.txn_id)) {
      store.transactions.push({ ...t, relay_received_at: new Date().toISOString() });
      existingIds.add(t.txn_id);
      added++;
    }
  }
  saveStore(store);
  res.json({ ok: true, added });
});

// الجهاز يسحب كل المعاملات اللي وصلت الخادم بعد وقت معيّن (باستثناء معاملاته هو)
// query: ?since=<ISO date>&device_id=<my-device-id>
app.get('/pull', checkAuth, (req, res) => {
  const { since, device_id } = req.query;
  const store = loadStore();
  const sinceDate = since ? new Date(since) : new Date(0);
  const results = store.transactions.filter(t =>
    t.origin_device !== device_id &&
    new Date(t.relay_received_at) > sinceDate
  );
  res.json({ transactions: results, server_time: new Date().toISOString() });
});

app.get('/health', (req, res) => res.json({ ok: true }));

const PORT = process.env.PORT || 4000;
app.listen(PORT, () => console.log(`Relay server running on port ${PORT}`));
