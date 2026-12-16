const express = require('express');
const cors = require('cors');
require('dotenv').config();

const app = express();
const PORT = process.env.PORT || 3001;

const KIPAY_API_KEY = process.env.KIPAY_API_KEY;
const KIPAY_BASE_URL = process.env.KIPAY_BASE_URL || 'https://api.kipay.biz.id';

const AI_API_KEY  = process.env.AI_API_KEY;
const AI_BASE_URL = process.env.AI_BASE_URL || 'https://api.openai.com/v1';
const AI_MODEL    = process.env.AI_MODEL || 'gpt-4o-mini';

app.use(cors({ origin: process.env.ALLOWED_ORIGIN || '*' }));
app.use(express.json());

const cancelTokens = new Map();

/* ============ POST /api/create-payment ============ */
app.post('/api/create-payment', async (req, res) => {
  try {
    const { amount, note } = req.body;
    if (!amount || typeof amount !== 'number' || amount < 1) {
      return res.status(400).json({ error: 'amount wajib integer ≥ 1' });
    }
    const url = `${KIPAY_BASE_URL}/api/pay/${KIPAY_API_KEY}/transactions`;
    const kipayRes = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ amount: Math.floor(amount), note: note || null })
    });
    const data = await kipayRes.json();
    if (!kipayRes.ok) {
      return res.status(kipayRes.status).json({
        error: data.message || 'Gagal buat transaksi',
        detail: data
      });
    }
    if (data.cancel_token) cancelTokens.set(data.trx_id, data.cancel_token);
    res.status(201).json({
      trx_id: data.trx_id,
      amount: data.amount,
      requested_amount: data.requested_amount,
      fee_amount: data.fee_amount,
      unique_code: data.unique_code,
      status: data.status,
      qr_payload: data.qr_payload,
      qr_url: data.qr_url,
      merchant_name: data.merchant_name,
      expires_at: data.expires_at,
      created_at: data.created_at,
      mode: data.mode
    });
  } catch (err) {
    console.error('[create-payment]', err);
    res.status(500).json({ error: 'Server error: ' + err.message });
  }
});

/* ============ GET /api/check-payment/:trxId ============ */
app.get('/api/check-payment/:trxId', async (req, res) => {
  try {
    const { trxId } = req.params;
    const url = `${KIPAY_BASE_URL}/api/pay/${KIPAY_API_KEY}/transactions/${trxId}`;
    const kipayRes = await fetch(url);
    const data = await kipayRes.json();
    if (!kipayRes.ok) {
      return res.status(kipayRes.status).json({
        error: data.message || 'Transaksi tidak ditemukan'
      });
    }
    res.json({
      trx_id: data.trx_id,
      status: data.status,
      amount: data.amount,
      matched_at: data.matched_at,
      expires_at: data.expires_at
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/* ============ GET /api/qr/:trxId ============ */
app.get('/api/qr/:trxId', async (req, res) => {
  try {
    const { trxId } = req.params;
    const url = `${KIPAY_BASE_URL}/api/pay/${KIPAY_API_KEY}/transactions/${trxId}/qr.png`;
    const kipayRes = await fetch(url);
    if (!kipayRes.ok) return res.status(kipayRes.status).send('QR not found');
    res.set('Content-Type', kipayRes.headers.get('content-type') || 'image/png');
    res.set('Cache-Control', 'public, max-age=3600');
    const buf = Buffer.from(await kipayRes.arrayBuffer());
    res.send(buf);
  } catch (err) {
    res.status(500).send('Server error');
  }
});

/* ============ POST /api/cancel-payment/:trxId ============ */
app.post('/api/cancel-payment/:trxId', async (req, res) => {
  try {
    const { trxId } = req.params;
    const cancelToken = cancelTokens.get(trxId);
    if (!cancelToken) return res.status(404).json({ error: 'Cancel token tidak ditemukan' });
    const url = `${KIPAY_BASE_URL}/api/pay/${KIPAY_API_KEY}/transactions/${trxId}/cancel`;
    const kipayRes = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cancel_token: cancelToken })
    });
    const data = await kipayRes.json();
    if (kipayRes.ok) cancelTokens.delete(trxId);
    res.status(kipayRes.status).json(data);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/* ============ POST /api/chat ============ */
app.post('/api/chat', async (req, res) => {
  try {
    const { messages, stream = false, model } = req.body;
    if (!Array.isArray(messages) || messages.length === 0) {
      return res.status(400).json({ error: 'messages wajib array' });
    }
    if (!AI_API_KEY) {
      return res.status(500).json({ error: 'AI_API_KEY belum diset di .env' });
    }
    const url = `${AI_BASE_URL}/chat/completions`;
    const aiRes = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${AI_API_KEY}`
      },
      body: JSON.stringify({
        model: model || AI_MODEL,
        messages,
        stream
      })
    });
    if (!aiRes.ok) {
      const err = await aiRes.text();
      return res.status(aiRes.status).json({ error: 'AI error', detail: err });
    }
    if (!stream) {
      const data = await aiRes.json();
      return res.json(data);
    }
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();
    const reader = aiRes.body.getReader();
    const decoder = new TextDecoder();
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        res.write(decoder.decode(value, { stream: true }));
      }
    } catch (e) {
      console.warn('Stream error:', e);
    } finally {
      res.end();
    }
  } catch (err) {
    console.error('[chat]', err);
    if (!res.headersSent) {
      res.status(500).json({ error: 'Server error: ' + err.message });
    } else {
      res.end();
    }
  }
});

app.listen(PORT, () => {
  console.log(`✅ Proxy berjalan di http://localhost:${PORT}`);
});