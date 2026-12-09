require('dotenv').config();
const express = require('express');
const cors = require('cors');
const fs = require('fs');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;
const DB_PATH = path.join(__dirname, 'data', 'db.json');
const ADMIN_KEY = process.env.ADMIN_KEY || 'aurelia-admin-2026';

app.use(cors());
app.use(express.json({ limit: '2mb' }));
app.use(express.static(__dirname));

const DEFAULT_PROMOS = [
  { code: 'AURELIA15', discountPercent: 15, minOrder: 100, active: true, label: '15% Welcome Luxury' },
  { code: 'LUXURY20', discountPercent: 20, minOrder: 250, active: true, label: '20% Signature Collection' },
  { code: 'VIP10', discountPercent: 10, minOrder: 0, active: true, label: '10% VIP Privilege' }
];

function ensureDb() {
  const dir = path.dirname(DB_PATH);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  if (!fs.existsSync(DB_PATH)) {
    const initial = { products: [], orders: [], promos: DEFAULT_PROMOS, contacts: [] };
    fs.writeFileSync(DB_PATH, JSON.stringify(initial, null, 2), 'utf8');
  }
}

function readDb() {
  ensureDb();
  try {
    const raw = fs.readFileSync(DB_PATH, 'utf8');
    const parsed = JSON.parse(raw);
    if (!parsed.promos || !parsed.promos.length) parsed.promos = DEFAULT_PROMOS;
    if (!parsed.orders) parsed.orders = [];
    if (!parsed.products) parsed.products = [];
    if (!parsed.contacts) parsed.contacts = [];
    return parsed;
  } catch (err) {
    return { products: [], orders: [], promos: DEFAULT_PROMOS, contacts: [] };
  }
}

function writeDb(data) {
  ensureDb();
  fs.writeFileSync(DB_PATH, JSON.stringify(data, null, 2), 'utf8');
}

function requireAdmin(req, res, next) {
  const key = req.headers['x-admin-key'] || req.query.adminKey;
  if (key !== ADMIN_KEY) {
    return res.status(401).json({ success: false, error: 'Unauthorized: invalid admin key' });
  }
  next();
}

async function sendTelegramMessage(text) {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID;
  if (!token || !chatId || token === 'your_telegram_bot_token_here') {
    return { sent: false, reason: 'Telegram credentials not configured in .env' };
  }
  try {
    const response = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        text,
        parse_mode: 'HTML'
      })
    });
    const data = await response.json();
    if (!data.ok) {
      return { sent: false, reason: data.description || 'Telegram API error' };
    }
    return { sent: true };
  } catch (err) {
    return { sent: false, reason: err.message };
  }
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

app.get('/api/health', (req, res) => {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID;
  res.json({
    status: 'ok',
    telegramConfigured: Boolean(token && chatId && token !== 'your_telegram_bot_token_here'),
    timestamp: new Date().toISOString()
  });
});

// Seed products from frontend if db.products is empty
app.post('/api/products/seed', (req, res) => {
  const db = readDb();
  if (db.products.length === 0 && Array.isArray(req.body.products)) {
    db.products = req.body.products;
    writeDb(db);
  }
  res.json({ success: true, products: db.products });
});

app.get('/api/products', (req, res) => {
  const db = readDb();
  res.json({ success: true, products: db.products });
});

app.post('/api/products', requireAdmin, (req, res) => {
  const db = readDb();
  const item = req.body;
  if (!item || !item.name || !item.brand) {
    return res.status(400).json({ success: false, error: 'Name and brand are required' });
  }
  const newProduct = {
    id: item.id || 'p-' + Date.now(),
    slug: item.slug || item.name.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
    name: item.name,
    brand: item.brand,
    country: item.country || 'France',
    category: item.category || 'unisex',
    collection: item.collection || 'signature',
    isNew: Boolean(item.isNew),
    isPremium: Boolean(item.isPremium),
    isGiftSet: Boolean(item.isGiftSet),
    recommendedFor: item.recommendedFor || item.category || 'unisex',
    prices: item.prices || { '30': 95, '50': 140, '100': 210 },
    rating: Number(item.rating) || 4.9,
    reviewCount: Number(item.reviewCount) || 12,
    image: item.image || 'assets/images/perfume-oud.jpg',
    description: item.description || {
      uz: 'Hashamatli va uzoq saqlanadigan parfyum kompozitsiyasi.',
      ru: 'Роскошная и стойкая парфюмерная композиция.',
      en: 'A luxurious and long-lasting haute parfumerie composition.'
    },
    notes: item.notes || {
      top: ['Bergamot', 'Saffron'],
      heart: ['Damask Rose', 'Amber'],
      base: ['Oud', 'Vanilla', 'Sandalwood']
    },
    reviews: item.reviews || []
  };
  db.products.unshift(newProduct);
  writeDb(db);
  res.json({ success: true, product: newProduct });
});

app.put('/api/products/:id', requireAdmin, (req, res) => {
  const db = readDb();
  const idx = db.products.findIndex(p => p.id === req.params.id);
  if (idx === -1) return res.status(404).json({ success: false, error: 'Product not found' });
  db.products[idx] = { ...db.products[idx], ...req.body, id: req.params.id };
  writeDb(db);
  res.json({ success: true, product: db.products[idx] });
});

app.delete('/api/products/:id', requireAdmin, (req, res) => {
  const db = readDb();
  const before = db.products.length;
  db.products = db.products.filter(p => p.id !== req.params.id);
  if (db.products.length === before) {
    return res.status(404).json({ success: false, error: 'Product not found' });
  }
  writeDb(db);
  res.json({ success: true });
});

app.post('/api/products/:id/reviews', (req, res) => {
  const db = readDb();
  const product = db.products.find(p => p.id === req.params.id);
  const { author, rating, comment } = req.body;
  if (!author || !rating || !comment) {
    return res.status(400).json({ success: false, error: 'Author, rating, and comment are required' });
  }
  const review = {
    id: 'rev-' + Date.now(),
    author: String(author).slice(0, 60),
    rating: Math.min(5, Math.max(1, Number(rating))),
    comment: String(comment).slice(0, 600),
    date: new Date().toISOString().slice(0, 10)
  };
  if (product) {
    product.reviews = product.reviews || [];
    product.reviews.unshift(review);
    const sum = product.reviews.reduce((acc, r) => acc + r.rating, 0);
    product.reviewCount = (product.reviewCount || 0) + 1;
    product.rating = Number((sum / product.reviews.length).toFixed(1));
    writeDb(db);
  }
  res.json({ success: true, review });
});

app.get('/api/promos', (req, res) => {
  const db = readDb();
  res.json({ success: true, promos: db.promos });
});

app.post('/api/promos/validate', (req, res) => {
  const db = readDb();
  const code = String(req.body.code || '').trim().toUpperCase();
  const subtotal = Number(req.body.subtotal) || 0;
  const promo = db.promos.find(p => p.code === code && p.active);
  if (!promo) {
    return res.status(404).json({ success: false, error: 'Invalid or expired promo code' });
  }
  if (subtotal < promo.minOrder) {
    return res.status(400).json({
      success: false,
      error: `Minimum order of $${promo.minOrder} required for ${promo.code}`
    });
  }
  const discountAmount = Number(((subtotal * promo.discountPercent) / 100).toFixed(2));
  res.json({ success: true, promo, discountAmount });
});

app.post('/api/promos', requireAdmin, (req, res) => {
  const db = readDb();
  const code = String(req.body.code || '').trim().toUpperCase();
  const discountPercent = Number(req.body.discountPercent) || 10;
  const minOrder = Number(req.body.minOrder) || 0;
  if (!code) return res.status(400).json({ success: false, error: 'Promo code required' });
  const existing = db.promos.find(p => p.code === code);
  if (existing) {
    existing.discountPercent = discountPercent;
    existing.minOrder = minOrder;
    existing.active = req.body.active !== undefined ? Boolean(req.body.active) : true;
  } else {
    db.promos.push({ code, discountPercent, minOrder, active: true, label: `${discountPercent}% Off` });
  }
  writeDb(db);
  res.json({ success: true, promos: db.promos });
});

app.get('/api/orders', (req, res) => {
  const db = readDb();
  const phone = req.query.phone;
  if (phone) {
    const normalized = String(phone).replace(/\D/g, '');
    const filtered = db.orders.filter(o => String(o.customer?.phone || '').replace(/\D/g, '').includes(normalized));
    return res.json({ success: true, orders: filtered });
  }
  const key = req.headers['x-admin-key'] || req.query.adminKey;
  if (key === ADMIN_KEY) {
    return res.json({ success: true, orders: db.orders });
  }
  res.status(401).json({ success: false, error: 'Phone filter or admin key required' });
});

app.post('/api/orders', async (req, res) => {
  const db = readDb();
  const { customer, items, promoCode, paymentMethod, deliveryMethod, notes } = req.body;

  if (!customer || !customer.fullName || !customer.phone || !customer.address) {
    return res.status(400).json({ success: false, error: 'Customer name, phone, and address are required' });
  }
  if (!Array.isArray(items) || items.length === 0) {
    return res.status(400).json({ success: false, error: 'Order must contain at least one item' });
  }

  const subtotal = items.reduce((sum, it) => sum + Number(it.price) * Number(it.quantity), 0);
  let discountAmount = 0;
  let appliedPromo = null;
  if (promoCode) {
    const promo = db.promos.find(p => p.code === String(promoCode).toUpperCase() && p.active);
    if (promo && subtotal >= promo.minOrder) {
      discountAmount = Number(((subtotal * promo.discountPercent) / 100).toFixed(2));
      appliedPromo = promo.code;
    }
  }
  const shippingCost = deliveryMethod === 'express' ? 15 : 0;
  const total = Number((subtotal - discountAmount + shippingCost).toFixed(2));

  const order = {
    id: 'AUR-' + Math.floor(100000 + Math.random() * 900000),
    createdAt: new Date().toISOString(),
    status: 'Pending',
    customer: {
      fullName: String(customer.fullName).trim(),
      phone: String(customer.phone).trim(),
      city: String(customer.city || 'Tashkent').trim(),
      address: String(customer.address).trim()
    },
    deliveryMethod: deliveryMethod || 'standard',
    paymentMethod: paymentMethod || 'card',
    notes: String(notes || '').trim(),
    items: items.map(it => ({
      id: it.id,
      name: it.name,
      brand: it.brand,
      volume: it.volume,
      price: Number(it.price),
      quantity: Number(it.quantity)
    })),
    subtotal: Number(subtotal.toFixed(2)),
    promoCode: appliedPromo,
    discountAmount,
    shippingCost,
    total
  };

  db.orders.unshift(order);
  writeDb(db);

  const itemsText = order.items
    .map(i => `• <b>${escapeHtml(i.name)}</b> (${escapeHtml(i.volume)} ml) × ${i.quantity} — $${(i.price * i.quantity).toFixed(2)}`)
    .join('\n');

  const tgMessage = [
    `✨ <b>YANGI BUYURTMA — MAISON AURÉLIA</b>`,
    `🆔 <b>Buyurtma:</b> #${escapeHtml(order.id)}`,
    `👤 <b>Mijoz:</b> ${escapeHtml(order.customer.fullName)}`,
    `📞 <b>Telefon:</b> ${escapeHtml(order.customer.phone)}`,
    `📍 <b>Manzil:</b> ${escapeHtml(order.customer.city)}, ${escapeHtml(order.customer.address)}`,
    `🚚 <b>Yetkazib berish:</b> ${escapeHtml(order.deliveryMethod)} | 💳 <b>To'lov:</b> ${escapeHtml(order.paymentMethod)}`,
    ``,
    `🛍 <b>Mahsulotlar:</b>`,
    itemsText,
    ``,
    `💰 <b>Oraliq summa:</b> $${order.subtotal.toFixed(2)}`,
    order.discountAmount > 0 ? `🎟 <b>Promo (${escapeHtml(order.promoCode)}):</b> -$${order.discountAmount.toFixed(2)}` : null,
    `📦 <b>Yetkazish:</b> $${order.shippingCost.toFixed(2)}`,
    `💎 <b>JAMI:</b> <b>$${order.total.toFixed(2)}</b>`,
    order.notes ? `📝 <b>Izoh:</b> ${escapeHtml(order.notes)}` : null
  ]
    .filter(Boolean)
    .join('\n');

  const tgResult = await sendTelegramMessage(tgMessage);

  res.json({
    success: true,
    order,
    telegramSent: tgResult.sent,
    telegramNote: tgResult.reason || 'Delivered to Telegram'
  });
});

app.patch('/api/orders/:id/status', requireAdmin, (req, res) => {
  const db = readDb();
  const order = db.orders.find(o => o.id === req.params.id);
  if (!order) return res.status(404).json({ success: false, error: 'Order not found' });
  order.status = req.body.status || order.status;
  writeDb(db);
  res.json({ success: true, order });
});

app.post('/api/contact', async (req, res) => {
  const db = readDb();
  const { name, email, phone, message } = req.body;
  if (!name || !message) {
    return res.status(400).json({ success: false, error: 'Name and message are required' });
  }
  const entry = {
    id: 'msg-' + Date.now(),
    name,
    email: email || '',
    phone: phone || '',
    message,
    createdAt: new Date().toISOString()
  };
  db.contacts.unshift(entry);
  writeDb(db);

  const tgText = `📩 <b>YANGI MUROJAAT — MAISON AURÉLIA</b>\n👤 <b>Ism:</b> ${escapeHtml(name)}\n📧 <b>Email:</b> ${escapeHtml(email)}\n📞 <b>Telefon:</b> ${escapeHtml(phone)}\n💬 <b>Xabar:</b> ${escapeHtml(message)}`;
  const tgResult = await sendTelegramMessage(tgText);
  res.json({ success: true, entry, telegramSent: tgResult.sent });
});

app.listen(PORT, () => {
  ensureDb();
  console.log(`Maison Aurélia server running at http://localhost:${PORT}`);
});
