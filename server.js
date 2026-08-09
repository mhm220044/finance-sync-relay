// =============================================================
// خادم الترحيل (Relay) — الحلقة الوسطى بين الأجهزة الثلاثة
// دوره فقط: استقبال معاملات جديدة من أي جهاز، وتسليمها لبقية الأجهزة
// لا يخزّن أرصدة ولا يحسب شيء، فقط "صندوق بريد" مشترك للمعاملات
// =============================================================
const express = require('express');
const cors = require('cors');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const app = express();
app.use(cors());
app.use(express.json({ limit: '2mb' }));

const DATA_FILE = path.join(__dirname, 'relay-store.json');
const API_KEY = process.env.RELAY_API_KEY || 'change-me'; // غيّرها قبل الرفع

function hashPassword(password, salt) {
  return crypto.pbkdf2Sync(password, salt, 100000, 32, 'sha256').toString('hex');
}

function loadStore() {
  if (!fs.existsSync(DATA_FILE)) return { transactions: [], users: [] };
  const store = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
  if (!store.users) store.users = [];
  return store;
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

// إنشاء مستخدم جديد (يُستخدم مرة عند إعداد كل شخص له حساب دخول)
// body: { username, password }
app.post('/register', checkAuth, (req, res) => {
  const { username, password } = req.body;
  if (!username || !password) {
    return res.status(400).json({ error: 'يجب إدخال اسم مستخدم وكلمة سر' });
  }
  const store = loadStore();
  if (store.users.find(u => u.username === username)) {
    return res.status(409).json({ error: 'اسم المستخدم موجود مسبقًا' });
  }
  const salt = crypto.randomBytes(16).toString('hex');
  const password_hash = hashPassword(password, salt);
  store.users.push({ username, salt, password_hash, created_at: new Date().toISOString() });
  saveStore(store);
  res.json({ ok: true });
});

// التحقق من تسجيل الدخول
// body: { username, password }
app.post('/login', checkAuth, (req, res) => {
  const { username, password } = req.body;
  const store = loadStore();
  const user = store.users.find(u => u.username === username);
  if (!user) return res.status(401).json({ error: 'بيانات الدخول غير صحيحة' });
  const hash = hashPassword(password, user.salt);
  if (hash !== user.password_hash) {
    return res.status(401).json({ error: 'بيانات الدخول غير صحيحة' });
  }
  res.json({ ok: true, username });
});

app.get('/health', (req, res) => res.json({ ok: true }));

const PORT = process.env.PORT || 4000;
app.listen(PORT, () => console.log(`Relay server running on port ${PORT}`));
