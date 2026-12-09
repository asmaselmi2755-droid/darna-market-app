'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { db, DB_PATH, hashPassword, verifyPassword } = require('./db');

const PORT = Number(process.env.PORT || 3000);
const UPLOAD_DIR = path.join(__dirname, '..', 'public', 'images', 'uploads');
const DIST_DIR = path.join(__dirname, '..', 'dist', 'darna-market', 'browser');

fs.mkdirSync(UPLOAD_DIR, { recursive: true });

function nowFormatted() {
  return new Date().toLocaleString('fr-FR', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit'
  });
}

function mapProduct(row) {
  return {
    id: row.id,
    sku: row.sku,
    name: row.name,
    category: row.category,
    price: Number(row.price),
    supplierPrice: Number(row.supplier_price),
    image: row.image,
    stock: Number(row.stock),
    minStockAlert: Number(row.min_stock_alert),
    supplierId: row.supplier_id,
    supplierName: row.supplier_name,
    description: row.description,
    isRawMaterial: Boolean(row.is_raw_material)
  };
}

function mapSupplier(row) {
  const countRow = db.prepare('SELECT COUNT(*) AS cnt FROM products WHERE supplier_id = ? AND active = 1').get(row.id);
  return {
    id: row.id,
    name: row.name,
    contactPerson: row.contact_person,
    specialty: row.specialty,
    city: row.city,
    phone: row.phone,
    email: row.email,
    balanceDT: Number(row.balance_dt),
    productsCount: Number(countRow?.cnt || 0),
    totalB2BPurchasesDT: Number(row.total_b2b_purchases_dt),
    rating: Number(row.rating)
  };
}

function mapOrder(row) {
  const items = db.prepare('SELECT * FROM order_items WHERE order_id = ?').all(row.id).map(it => ({
    productId: it.product_id,
    productName: it.product_name,
    category: it.category,
    quantity: Number(it.quantity),
    unitPrice: Number(it.unit_price),
    totalPrice: Number(it.total_price),
    image: it.image,
    isSupplierPurchase: Boolean(it.is_supplier_purchase)
  }));

  let paymentDetails = { method: row.payment_method };
  try {
    paymentDetails = JSON.parse(row.payment_details_json);
  } catch {}

  return {
    id: row.id,
    orderNumber: row.order_number,
    invoiceNumber: row.invoice_number,
    date: row.date,
    customerName: row.customer_name,
    customerPhone: row.customer_phone,
    customerAddress: row.customer_address,
    customerCity: row.customer_city,
    customerRole: row.customer_role,
    supplierId: row.supplier_id || undefined,
    items,
    subtotal: Number(row.subtotal),
    shippingFee: Number(row.shipping_fee),
    totalAmount: Number(row.total_amount),
    paymentMethod: row.payment_method,
    paymentDetails,
    paymentStatus: row.payment_status,
    orderStatus: row.order_status,
    validatedBy: row.validated_by || undefined,
    validatedAt: row.validated_at || undefined
  };
}

function mapStockMovement(row) {
  return {
    id: row.id,
    timestamp: row.timestamp,
    productId: row.product_id,
    productName: row.product_name,
    type: row.type,
    quantity: Number(row.quantity),
    remainingStock: Number(row.remaining_stock),
    reason: row.reason,
    actor: row.actor
  };
}

function mapUser(row) {
  let permissions = [];
  try {
    permissions = JSON.parse(row.permissions_json || '[]');
  } catch {}
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    phone: row.phone,
    role: row.role,
    supplierId: row.supplier_id || undefined,
    permissions,
    active: Boolean(row.active),
    createdAt: row.created_at
  };
}

function getAllBootstrapData() {
  const products = db.prepare('SELECT * FROM products WHERE active = 1 ORDER BY rowid DESC').all().map(mapProduct);
  const suppliers = db.prepare('SELECT * FROM suppliers ORDER BY rowid ASC').all().map(mapSupplier);
  const orders = db.prepare('SELECT * FROM orders ORDER BY rowid DESC').all().map(mapOrder);
  const stockMovements = db.prepare('SELECT * FROM stock_movements ORDER BY rowid DESC LIMIT 200').all().map(mapStockMovement);
  const admins = db.prepare("SELECT * FROM users WHERE role IN ('secondary_admin', 'super_admin') ORDER BY rowid ASC").all().map(mapUser);
  const messages = db.prepare('SELECT * FROM contact_messages ORDER BY rowid DESC').all();
  const supplierPayouts = db.prepare('SELECT * FROM supplier_payouts ORDER BY rowid DESC').all();
  return { products, suppliers, orders, stockMovements, admins, messages, supplierPayouts };
}

function createSessionToken(userId) {
  const token = crypto.randomBytes(24).toString('hex');
  db.prepare('INSERT INTO sessions (token, user_id, created_at) VALUES (?, ?, ?)').run(
    token,
    userId,
    new Date().toISOString()
  );
  return token;
}

function getBearerToken(req) {
  const auth = req.headers.authorization || '';
  if (auth.startsWith('Bearer ')) return auth.slice(7).trim();
  return null;
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization'
  });
  res.end(body);
}

function parseBody(req) {
  return new Promise((resolve, reject) => {
    let total = 0;
    const chunks = [];
    req.on('data', chunk => {
      total += chunk.length;
      if (total > 8 * 1024 * 1024) {
        reject(new Error('Payload too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('Invalid JSON body'));
      }
    });
    req.on('error', reject);
  });
}

function saveBase64ImageIfNeeded(imageInput) {
  if (!imageInput || typeof imageInput !== 'string') {
    return '/images/assiette-poterie.jpg';
  }
  const match = imageInput.match(/^data:image\/(png|jpeg|jpg|webp);base64,(.+)$/i);
  if (!match) {
    return imageInput;
  }
  const ext = match[1].toLowerCase() === 'jpeg' ? 'jpg' : match[1].toLowerCase();
  const filename = `prod-${Date.now()}-${crypto.randomBytes(4).toString('hex')}.${ext}`;
  const fullPath = path.join(UPLOAD_DIR, filename);
  fs.writeFileSync(fullPath, Buffer.from(match[2], 'base64'));
  return `/images/uploads/${filename}`;
}

function serveStaticIfFound(reqPath, res) {
  const cleanPath = decodeURIComponent(reqPath.split('?')[0]);
  const publicFile = path.join(__dirname, '..', 'public', cleanPath);
  const distFile = path.join(DIST_DIR, cleanPath === '/' ? 'index.html' : cleanPath);

  const candidates = [publicFile, distFile];
  for (const filePath of candidates) {
    if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
      const ext = path.extname(filePath).toLowerCase();
      const mimeMap = {
        '.html': 'text/html; charset=utf-8',
        '.js': 'application/javascript; charset=utf-8',
        '.css': 'text/css; charset=utf-8',
        '.png': 'image/png',
        '.jpg': 'image/jpeg',
        '.jpeg': 'image/jpeg',
        '.webp': 'image/webp',
        '.svg': 'image/svg+xml',
        '.ico': 'image/x-icon',
        '.json': 'application/json'
      };
      res.writeHead(200, {
        'Content-Type': mimeMap[ext] || 'application/octet-stream',
        'Access-Control-Allow-Origin': '*'
      });
      fs.createReadStream(filePath).pipe(res);
      return true;
    }
  }
  return false;
}

const server = http.createServer(async (req, res) => {
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization'
    });
    return res.end();
  }

  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = url.pathname;

  try {
    // Health check
    if (req.method === 'GET' && pathname === '/api/health') {
      return sendJson(res, 200, { ok: true, database: DB_PATH });
    }

    // Bootstrap all marketplace data from SQLite
    if (req.method === 'GET' && pathname === '/api/bootstrap') {
      return sendJson(res, 200, getAllBootstrapData());
    }

    // AUTH: Login
    if (req.method === 'POST' && pathname === '/api/auth/login') {
      const { email, password } = await parseBody(req);
      if (!email || !password) {
        return sendJson(res, 400, { error: 'Email et mot de passe requis.' });
      }
      const user = db.prepare('SELECT * FROM users WHERE LOWER(email) = LOWER(?)').get(email.trim());
      if (!user || !verifyPassword(password, user.password_hash)) {
        return sendJson(res, 401, { error: 'Email ou mot de passe incorrect.' });
      }
      if (!user.active) {
        return sendJson(res, 403, { error: 'Ce compte est désactivé. Contactez l’Admin Principal.' });
      }
      const token = createSessionToken(user.id);
      return sendJson(res, 200, { user: mapUser(user), token });
    }

    // AUTH: Restore session
    if (req.method === 'GET' && pathname === '/api/auth/me') {
      const token = getBearerToken(req);
      if (!token) return sendJson(res, 401, { error: 'Non authentifié.' });
      const sess = db.prepare('SELECT user_id FROM sessions WHERE token = ?').get(token);
      if (!sess) return sendJson(res, 401, { error: 'Session expirée.' });
      const user = db.prepare('SELECT * FROM users WHERE id = ? AND active = 1').get(sess.user_id);
      if (!user) return sendJson(res, 401, { error: 'Utilisateur introuvable ou inactif.' });
      return sendJson(res, 200, { user: mapUser(user) });
    }

    // AUTH: Logout
    if (req.method === 'POST' && pathname === '/api/auth/logout') {
      const token = getBearerToken(req);
      if (token) {
        db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
      }
      return sendJson(res, 200, { ok: true });
    }

    // AUTH: Register (client or supplier)
    if (req.method === 'POST' && pathname === '/api/auth/register') {
      const body = await parseBody(req);
      const { name, email, phone, password, role, city, specialty } = body;
      if (!name || !email || !phone || !password) {
        return sendJson(res, 400, { error: 'Tous les champs obligatoires doivent être remplis.' });
      }
      const existing = db.prepare('SELECT id FROM users WHERE LOWER(email) = LOWER(?)').get(email.trim());
      if (existing) {
        return sendJson(res, 409, { error: 'Un compte avec cet email existe déjà.' });
      }

      const targetRole = role === 'supplier' ? 'supplier' : 'client';
      const userId = 'usr-' + Date.now();
      const now = new Date().toISOString();
      let supplierId = null;

      db.exec('BEGIN');
      try {
        if (targetRole === 'supplier') {
          supplierId = 'sup-' + Date.now();
          db.prepare(`
            INSERT INTO suppliers (id, name, contact_person, specialty, city, phone, email, balance_dt, total_b2b_purchases_dt, rating, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, 0, 0, 5.0, ?)
          `).run(
            supplierId,
            body.companyName || name,
            name,
            specialty || 'Artisanat & Terroir Tunisien',
            city || 'Tunis',
            phone,
            email.trim(),
            now
          );
        }

        db.prepare(`
          INSERT INTO users (id, name, email, phone, password_hash, role, supplier_id, permissions_json, active, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, '[]', 1, ?)
        `).run(userId, name.trim(), email.trim(), phone.trim(), hashPassword(password), targetRole, supplierId, now);

        db.exec('COMMIT');
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }

      const createdUser = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
      const token = createSessionToken(userId);
      const suppliers = db.prepare('SELECT * FROM suppliers ORDER BY rowid ASC').all().map(mapSupplier);
      return sendJson(res, 201, { user: mapUser(createdUser), token, suppliers });
    }

    // CART SYNC WITH SQLITE
    if (req.method === 'GET' && pathname === '/api/cart') {
      const sessionKey = url.searchParams.get('sessionKey') || 'default';
      const rows = db.prepare(`
        SELECT c.quantity, p.*
        FROM cart_items c
        JOIN products p ON p.id = c.product_id
        WHERE c.session_key = ? AND p.active = 1 AND p.stock > 0
      `).all(sessionKey);
      const items = rows.map(r => ({
        product: mapProduct(r),
        quantity: Math.min(Number(r.quantity), Number(r.stock))
      }));
      return sendJson(res, 200, { items });
    }

    if (req.method === 'POST' && pathname === '/api/cart/sync') {
      const { sessionKey, items } = await parseBody(req);
      const key = sessionKey || 'default';
      const now = new Date().toISOString();
      db.exec('BEGIN');
      try {
        db.prepare('DELETE FROM cart_items WHERE session_key = ?').run(key);
        if (Array.isArray(items)) {
          const ins = db.prepare('INSERT INTO cart_items (session_key, product_id, quantity, updated_at) VALUES (?, ?, ?, ?)');
          for (const it of items) {
            if (it.productId && Number(it.quantity) > 0) {
              const exists = db.prepare('SELECT id FROM products WHERE id = ? AND active = 1').get(it.productId);
              if (exists) {
                ins.run(key, it.productId, Number(it.quantity), now);
              }
            }
          }
        }
        db.exec('COMMIT');
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
      return sendJson(res, 200, { ok: true });
    }

    // ADMINS: List / Create / Toggle / Delete Secondary Admins
    if (req.method === 'GET' && pathname === '/api/admins') {
      const admins = db.prepare("SELECT * FROM users WHERE role IN ('secondary_admin', 'super_admin') ORDER BY rowid ASC").all().map(mapUser);
      return sendJson(res, 200, { admins });
    }

    if (req.method === 'POST' && pathname === '/api/admins') {
      const { name, email, phone, password, permissions } = await parseBody(req);
      if (!name || !email || !phone) {
        return sendJson(res, 400, { error: 'Nom, email et téléphone obligatoires.' });
      }
      const existing = db.prepare('SELECT id FROM users WHERE LOWER(email) = LOWER(?)').get(email.trim());
      if (existing) {
        return sendJson(res, 409, { error: 'Cet email est déjà utilisé.' });
      }
      const id = 'usr-sec-' + Date.now();
      const perms = Array.isArray(permissions) && permissions.length > 0
        ? permissions
        : ['validate_payments', 'manage_orders', 'adjust_stock', 'reply_messages'];
      db.prepare(`
        INSERT INTO users (id, name, email, phone, password_hash, role, supplier_id, permissions_json, active, created_at)
        VALUES (?, ?, ?, ?, ?, 'secondary_admin', NULL, ?, 1, ?)
      `).run(id, name.trim(), email.trim(), phone.trim(), hashPassword(password || 'darna2026'), JSON.stringify(perms), new Date().toISOString());

      const admins = db.prepare("SELECT * FROM users WHERE role IN ('secondary_admin', 'super_admin') ORDER BY rowid ASC").all().map(mapUser);
      return sendJson(res, 201, { admins });
    }

    const adminMatch = pathname.match(/^\/api\/admins\/([^/]+)$/);
    if (adminMatch) {
      const adminId = adminMatch[1];
      if (req.method === 'PATCH') {
        const { active, permissions } = await parseBody(req);
        const existing = db.prepare('SELECT * FROM users WHERE id = ?').get(adminId);
        if (!existing) return sendJson(res, 404, { error: 'Administrateur introuvable.' });
        if (existing.role === 'super_admin' && active === false) {
          return sendJson(res, 400, { error: 'Impossible de désactiver le Super Admin.' });
        }
        const nextActive = typeof active === 'boolean' ? (active ? 1 : 0) : existing.active;
        const nextPerms = Array.isArray(permissions) ? JSON.stringify(permissions) : existing.permissions_json;
        db.prepare('UPDATE users SET active = ?, permissions_json = ? WHERE id = ?').run(nextActive, nextPerms, adminId);
        const admins = db.prepare("SELECT * FROM users WHERE role IN ('secondary_admin', 'super_admin') ORDER BY rowid ASC").all().map(mapUser);
        return sendJson(res, 200, { admins });
      }
      if (req.method === 'DELETE') {
        const existing = db.prepare('SELECT * FROM users WHERE id = ?').get(adminId);
        if (!existing) return sendJson(res, 404, { error: 'Administrateur introuvable.' });
        if (existing.role === 'super_admin') {
          return sendJson(res, 400, { error: 'Impossible de supprimer le Super Admin.' });
        }
        db.prepare('DELETE FROM users WHERE id = ?').run(adminId);
        const admins = db.prepare("SELECT * FROM users WHERE role IN ('secondary_admin', 'super_admin') ORDER BY rowid ASC").all().map(mapUser);
        return sendJson(res, 200, { admins });
      }
    }

    // PRODUCTS: GET / POST / PUT / DELETE / STOCK
    if (req.method === 'GET' && pathname === '/api/products') {
      const products = db.prepare('SELECT * FROM products WHERE active = 1 ORDER BY rowid DESC').all().map(mapProduct);
      return sendJson(res, 200, { products });
    }

    if (req.method === 'POST' && pathname === '/api/products') {
      const body = await parseBody(req);
      if (!body.name || !body.category || !body.price || !body.supplierPrice || !body.supplierId) {
        return sendJson(res, 400, { error: 'Informations produit incomplètes.' });
      }
      const id = 'prod-' + Date.now();
      const sku = body.sku || ('ART-' + Math.floor(1000 + Math.random() * 9000));
      const imagePath = saveBase64ImageIfNeeded(body.image);
      const isRaw = body.isRawMaterial || body.category === 'Matières premières (B2B)' ? 1 : 0;

      db.prepare(`
        INSERT INTO products (id, sku, name, category, price, supplier_price, image, stock, min_stock_alert, supplier_id, supplier_name, description, is_raw_material, active, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
      `).run(
        id,
        sku,
        body.name.trim(),
        body.category,
        Number(body.price),
        Number(body.supplierPrice),
        imagePath,
        Number(body.stock || 0),
        Number(body.minStockAlert || 5),
        body.supplierId,
        body.supplierName || 'Artisan Darna Market',
        body.description || 'Création artisanale tunisienne certifiée.',
        isRaw,
        new Date().toISOString()
      );

      if (Number(body.stock || 0) > 0) {
        db.prepare(`
          INSERT INTO stock_movements (id, timestamp, product_id, product_name, type, quantity, remaining_stock, reason, actor)
          VALUES (?, ?, ?, ?, 'in', ?, ?, ?, ?)
        `).run(
          'mov-' + Date.now(),
          nowFormatted(),
          id,
          body.name.trim(),
          Number(body.stock),
          Number(body.stock),
          'Stock initial nouveau produit',
          body.supplierName || 'Fournisseur'
        );
      }

      return sendJson(res, 201, getAllBootstrapData());
    }

    const prodStockMatch = pathname.match(/^\/api\/products\/([^/]+)\/stock$/);
    if (prodStockMatch && req.method === 'POST') {
      const prodId = prodStockMatch[1];
      const { quantityToAdd, reason, actor } = await parseBody(req);
      const prod = db.prepare('SELECT * FROM products WHERE id = ? AND active = 1').get(prodId);
      if (!prod) return sendJson(res, 404, { error: 'Produit introuvable.' });

      const qty = Number(quantityToAdd || 0);
      const newStock = Math.max(0, Number(prod.stock) + qty);
      const movType = qty >= 0 ? 'in' : 'adjustment';

      db.exec('BEGIN');
      try {
        db.prepare('UPDATE products SET stock = ? WHERE id = ?').run(newStock, prodId);
        db.prepare(`
          INSERT INTO stock_movements (id, timestamp, product_id, product_name, type, quantity, remaining_stock, reason, actor)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          'mov-' + Date.now() + '-' + Math.floor(Math.random() * 1000),
          nowFormatted(),
          prod.id,
          prod.name,
          movType,
          Math.abs(qty),
          newStock,
          reason || 'Ajustement stock ERP',
          actor || 'Admin'
        );
        db.exec('COMMIT');
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }

      return sendJson(res, 200, getAllBootstrapData());
    }

    const prodMatch = pathname.match(/^\/api\/products\/([^/]+)$/);
    if (prodMatch) {
      const prodId = prodMatch[1];
      if (req.method === 'PUT') {
        const body = await parseBody(req);
        const existing = db.prepare('SELECT * FROM products WHERE id = ? AND active = 1').get(prodId);
        if (!existing) return sendJson(res, 404, { error: 'Produit introuvable.' });

        const imagePath = body.image ? saveBase64ImageIfNeeded(body.image) : existing.image;
        const isRaw = typeof body.isRawMaterial === 'boolean'
          ? (body.isRawMaterial ? 1 : 0)
          : existing.is_raw_material;

        db.prepare(`
          UPDATE products
          SET name = ?, category = ?, price = ?, supplier_price = ?, stock = ?, min_stock_alert = ?, description = ?, image = ?, is_raw_material = ?
          WHERE id = ?
        `).run(
          body.name ?? existing.name,
          body.category ?? existing.category,
          Number(body.price ?? existing.price),
          Number(body.supplierPrice ?? existing.supplier_price),
          Number(body.stock ?? existing.stock),
          Number(body.minStockAlert ?? existing.min_stock_alert),
          body.description ?? existing.description,
          imagePath,
          isRaw,
          prodId
        );
        return sendJson(res, 200, getAllBootstrapData());
      }

      if (req.method === 'DELETE') {
        db.prepare('UPDATE products SET active = 0 WHERE id = ?').run(prodId);
        return sendJson(res, 200, getAllBootstrapData());
      }
    }

    // SUPPLIERS: GET / POST
    if (req.method === 'GET' && pathname === '/api/suppliers') {
      const suppliers = db.prepare('SELECT * FROM suppliers ORDER BY rowid ASC').all().map(mapSupplier);
      return sendJson(res, 200, { suppliers });
    }

    if (req.method === 'POST' && pathname === '/api/suppliers') {
      const body = await parseBody(req);
      if (!body.name || !body.contactPerson || !body.city || !body.phone || !body.email) {
        return sendJson(res, 400, { error: 'Champs fournisseur incomplets.' });
      }
      const id = 'sup-' + Date.now();
      db.prepare(`
        INSERT INTO suppliers (id, name, contact_person, specialty, city, phone, email, balance_dt, total_b2b_purchases_dt, rating, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, 0, 0, 5.0, ?)
      `).run(
        id,
        body.name.trim(),
        body.contactPerson.trim(),
        body.specialty || 'Artisanat Tunisien',
        body.city,
        body.phone.trim(),
        body.email.trim(),
        new Date().toISOString()
      );
      return sendJson(res, 201, getAllBootstrapData());
    }

    const supPayoutMatch = pathname.match(/^\/api\/suppliers\/([^/]+)\/payout$/);
    if (supPayoutMatch && req.method === 'POST') {
      const supId = supPayoutMatch[1];
      const { amount, method, reference, actor } = await parseBody(req);
      const sup = db.prepare('SELECT * FROM suppliers WHERE id = ?').get(supId);
      if (!sup) return sendJson(res, 404, { error: 'Fournisseur introuvable.' });

      const amt = Number(amount || 0);
      if (amt <= 0 || amt > Number(sup.balance_dt)) {
        return sendJson(res, 400, { error: 'Montant de virement invalide ou supérieur au solde disponible.' });
      }

      db.exec('BEGIN');
      try {
        db.prepare('UPDATE suppliers SET balance_dt = ROUND(balance_dt - ?, 2) WHERE id = ?').run(amt, supId);
        db.prepare(`
          INSERT INTO supplier_payouts (id, supplier_id, supplier_name, amount_dt, method, reference, actor, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          'pay-' + Date.now(),
          sup.id,
          sup.name,
          amt,
          method || 'D17',
          reference || ('VIR-' + Math.floor(10000 + Math.random() * 90000)),
          actor || 'Admin Principal',
          nowFormatted()
        );
        db.exec('COMMIT');
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }

      return sendJson(res, 200, getAllBootstrapData());
    }

    // ORDERS: GET / POST / VALIDATE / STATUS
    if (req.method === 'GET' && pathname === '/api/orders') {
      const orders = db.prepare('SELECT * FROM orders ORDER BY rowid DESC').all().map(mapOrder);
      return sendJson(res, 200, { orders });
    }

    if (req.method === 'POST' && pathname === '/api/orders') {
      const data = await parseBody(req);
      if (!data.paymentMethod || !['d17', 'credit_card', 'cash_on_delivery'].includes(data.paymentMethod)) {
        return sendJson(res, 400, { error: 'Moyen de paiement obligatoire avant validation (D17, Carte Bancaire ou Espèces).' });
      }
      if (!Array.isArray(data.items) || data.items.length === 0) {
        return sendJson(res, 400, { error: 'Le panier est vide.' });
      }
      if (!data.customerName || !data.customerPhone || !data.customerAddress) {
        return sendJson(res, 400, { error: 'Coordonnées de livraison incomplètes.' });
      }

      const isSupplier = data.customerRole === 'supplier';
      const orderId = 'ord-' + Date.now();
      const orderNum = `CMD-${isSupplier ? 'B2B' : 'TN'}-2026-${Math.floor(1000 + Math.random() * 9000)}`;
      const invoiceNum = `FACT-${isSupplier ? 'B2B' : '2026'}-${Math.floor(100 + Math.random() * 900)}`;
      const dateStr = nowFormatted();

      db.exec('BEGIN');
      try {
        let subtotal = 0;
        const resolvedItems = [];

        for (const item of data.items) {
          const prod = db.prepare('SELECT * FROM products WHERE id = ? AND active = 1').get(item.productId);
          if (!prod) {
            throw new Error(`Produit introuvable: ${item.productId}`);
          }
          const qty = Number(item.quantity);
          if (qty <= 0 || !Number.isInteger(qty)) {
            throw new Error(`Quantité invalide pour ${prod.name}`);
          }
          if (Number(prod.stock) < qty) {
            throw new Error(`Stock insuffisant pour "${prod.name}" (disponible: ${prod.stock})`);
          }
          const unitPrice = isSupplier ? Number(prod.supplier_price) : Number(prod.price);
          const totalPrice = unitPrice * qty;
          subtotal += totalPrice;

          resolvedItems.push({
            prod,
            qty,
            unitPrice,
            totalPrice
          });
        }

        const shippingFee = isSupplier && subtotal >= 100 ? 0 : 7;
        const totalAmount = subtotal + shippingFee;

        const details = data.paymentDetails || { method: data.paymentMethod };
        const isPaidInstantly =
          data.paymentMethod === 'credit_card' ||
          (data.paymentMethod === 'd17' && Boolean(details.d17TransactionCode && String(details.d17TransactionCode).trim()));

        const paymentStatus = isPaidInstantly ? 'paid' : 'pending';
        const orderStatus = isPaidInstantly ? 'validated' : 'pending_payment';
        const validatedBy = isPaidInstantly
          ? (data.paymentMethod === 'd17' ? 'Système Mobile D17' : 'Passerelle Monétique CB')
          : null;
        const validatedAt = isPaidInstantly ? dateStr : null;

        db.prepare(`
          INSERT INTO orders (id, order_number, invoice_number, date, customer_name, customer_phone, customer_address, customer_city, customer_role, supplier_id, subtotal, shipping_fee, total_amount, payment_method, payment_details_json, payment_status, order_status, validated_by, validated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          orderId,
          orderNum,
          invoiceNum,
          dateStr,
          data.customerName.trim(),
          data.customerPhone.trim(),
          data.customerAddress.trim(),
          data.customerCity || 'Tunis',
          data.customerRole || 'client',
          isSupplier ? (data.supplierId || null) : null,
          subtotal,
          shippingFee,
          totalAmount,
          data.paymentMethod,
          JSON.stringify(details),
          paymentStatus,
          orderStatus,
          validatedBy,
          validatedAt
        );

        const insertItem = db.prepare(`
          INSERT INTO order_items (order_id, product_id, product_name, category, quantity, unit_price, total_price, image, is_supplier_purchase)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);
        const updateStock = db.prepare('UPDATE products SET stock = ? WHERE id = ?');
        const insertMov = db.prepare(`
          INSERT INTO stock_movements (id, timestamp, product_id, product_name, type, quantity, remaining_stock, reason, actor)
          VALUES (?, ?, ?, ?, 'out', ?, ?, ?, ?)
        `);
        const creditSupplier = db.prepare('UPDATE suppliers SET balance_dt = balance_dt + ? WHERE id = ?');

        for (const ri of resolvedItems) {
          insertItem.run(
            orderId,
            ri.prod.id,
            ri.prod.name,
            ri.prod.category,
            ri.qty,
            ri.unitPrice,
            ri.totalPrice,
            ri.prod.image,
            isSupplier ? 1 : 0
          );

          const remaining = Number(ri.prod.stock) - ri.qty;
          updateStock.run(remaining, ri.prod.id);

          insertMov.run(
            'mov-' + Date.now() + '-' + Math.floor(Math.random() * 10000),
            dateStr,
            ri.prod.id,
            ri.prod.name,
            ri.qty,
            remaining,
            `Commande ${orderNum} (${data.paymentMethod.toUpperCase()})`,
            data.customerName.trim()
          );

          if (isPaidInstantly) {
            creditSupplier.run(ri.totalPrice * 0.9, ri.prod.supplier_id);
          }
        }

        if (isSupplier && data.supplierId) {
          db.prepare('UPDATE suppliers SET total_b2b_purchases_dt = total_b2b_purchases_dt + ? WHERE id = ?')
            .run(totalAmount, data.supplierId);
        }

        db.exec('COMMIT');
      } catch (e) {
        db.exec('ROLLBACK');
        return sendJson(res, 400, { error: e.message || 'Erreur lors du traitement de la commande.' });
      }

      const createdOrder = mapOrder(db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId));
      return sendJson(res, 201, { order: createdOrder, ...getAllBootstrapData() });
    }

    const validateOrderMatch = pathname.match(/^\/api\/orders\/([^/]+)\/validate-payment$/);
    if (validateOrderMatch && req.method === 'PATCH') {
      const orderId = validateOrderMatch[1];
      const { validatorName } = await parseBody(req);
      const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
      if (!order) return sendJson(res, 404, { error: 'Commande introuvable.' });

      db.exec('BEGIN');
      try {
        db.prepare(`
          UPDATE orders
          SET payment_status = 'paid',
              order_status = CASE WHEN order_status = 'pending_payment' THEN 'validated' ELSE order_status END,
              validated_by = ?,
              validated_at = ?
          WHERE id = ?
        `).run(validatorName || 'Admin Secondaire', nowFormatted(), orderId);

        if (order.payment_status !== 'paid') {
          const items = db.prepare('SELECT * FROM order_items WHERE order_id = ?').all(orderId);
          for (const it of items) {
            const prod = db.prepare('SELECT supplier_id FROM products WHERE id = ?').get(it.product_id);
            if (prod) {
              db.prepare('UPDATE suppliers SET balance_dt = balance_dt + ? WHERE id = ?')
                .run(Number(it.total_price) * 0.9, prod.supplier_id);
            }
          }
        }
        db.exec('COMMIT');
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }

      return sendJson(res, 200, getAllBootstrapData());
    }

    const orderStatusMatch = pathname.match(/^\/api\/orders\/([^/]+)\/status$/);
    if (orderStatusMatch && req.method === 'PATCH') {
      const orderId = orderStatusMatch[1];
      const { status, actorName } = await parseBody(req);
      const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
      if (!order) return sendJson(res, 404, { error: 'Commande introuvable.' });

      db.exec('BEGIN');
      try {
        // Restore stock if transitioning into 'cancelled'
        if (status === 'cancelled' && order.order_status !== 'cancelled') {
          const items = db.prepare('SELECT * FROM order_items WHERE order_id = ?').all(orderId);
          for (const it of items) {
            const prod = db.prepare('SELECT * FROM products WHERE id = ?').get(it.product_id);
            if (prod) {
              const restored = Number(prod.stock) + Number(it.quantity);
              db.prepare('UPDATE products SET stock = ? WHERE id = ?').run(restored, prod.id);
              db.prepare(`
                INSERT INTO stock_movements (id, timestamp, product_id, product_name, type, quantity, remaining_stock, reason, actor)
                VALUES (?, ?, ?, ?, 'in', ?, ?, ?, ?)
              `).run(
                'mov-' + Date.now() + '-' + Math.floor(Math.random() * 10000),
                nowFormatted(),
                prod.id,
                prod.name,
                Number(it.quantity),
                restored,
                `Annulation commande ${order.order_number}`,
                actorName || 'Admin'
              );
            }
          }
        }

        db.prepare('UPDATE orders SET order_status = ?, validated_by = COALESCE(?, validated_by) WHERE id = ?')
          .run(status, actorName || null, orderId);

        db.exec('COMMIT');
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }

      return sendJson(res, 200, getAllBootstrapData());
    }

    // CONTACT MESSAGES
    if (req.method === 'GET' && pathname === '/api/messages') {
      const messages = db.prepare('SELECT * FROM contact_messages ORDER BY rowid DESC').all();
      return sendJson(res, 200, { messages });
    }

    if (req.method === 'POST' && pathname === '/api/messages') {
      const { name, phone, email, subject, message } = await parseBody(req);
      if (!name || !message) {
        return sendJson(res, 400, { error: 'Nom et message obligatoires.' });
      }
      const id = 'msg-' + Date.now();
      db.prepare(`
        INSERT INTO contact_messages (id, name, phone, email, subject, message, status, created_at)
        VALUES (?, ?, ?, ?, ?, ?, 'new', ?)
      `).run(id, name.trim(), phone || '', email || '', subject || 'Demande générale', message.trim(), nowFormatted());
      return sendJson(res, 201, getAllBootstrapData());
    }

    const msgMatch = pathname.match(/^\/api\/messages\/([^/]+)$/);
    if (msgMatch && req.method === 'PATCH') {
      const { status } = await parseBody(req);
      db.prepare('UPDATE contact_messages SET status = ? WHERE id = ?').run(status || 'resolved', msgMatch[1]);
      return sendJson(res, 200, getAllBootstrapData());
    }

    // Visual SQLite Tables Inspector API & UI (for viewing all DB tables directly)
    if (req.method === 'GET' && pathname === '/api/db-inspector') {
      const tables = db.prepare("SELECT name, sql FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all();
      const selected = url.searchParams.get('table') || (tables[0] ? tables[0].name : '');
      const validNames = new Set(tables.map(t => t.name));
      const tableSummaries = tables.map(t => ({
        name: t.name,
        sql: t.sql,
        count: Number(db.prepare(`SELECT COUNT(*) AS cnt FROM "${t.name}"`).get().cnt)
      }));

      let columns = [];
      let rows = [];
      let schemaSql = '';
      if (selected && validNames.has(selected)) {
        columns = db.prepare(`PRAGMA table_info("${selected}")`).all();
        rows = db.prepare(`SELECT * FROM "${selected}" LIMIT 200`).all();
        schemaSql = tables.find(t => t.name === selected)?.sql || '';
      }
      return sendJson(res, 200, { database: DB_PATH, tables: tableSummaries, selected, schemaSql, columns, rows });
    }

    if (req.method === 'POST' && pathname === '/api/db-inspector/query') {
      const { sql } = await parseBody(req);
      const trimmed = String(sql || '').trim();
      if (!/^(SELECT|PRAGMA)\b/i.test(trimmed)) {
        return sendJson(res, 400, { error: 'Seules les requêtes de lecture (SELECT / PRAGMA) sont autorisées ici.' });
      }
      const rows = db.prepare(trimmed).all();
      return sendJson(res, 200, { rows });
    }

    if (req.method === 'GET' && pathname === '/db-admin') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(`<!DOCTYPE html>
<html lang="fr">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Darna Market — Base de Données (Tables)</title>
  <style>
    * { box-sizing: border-box; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
    body { margin: 0; background: #f1f5f9; color: #0f172a; display: flex; min-height: 100vh; }
    aside { width: 270px; background: #1e293b; color: #f8fafc; padding: 20px 14px; display: flex; flex-direction: column; gap: 10px; }
    aside h2 { font-size: 17px; margin: 0 0 4px 0; color: #4ade80; }
    .db-path { font-size: 11px; color: #94a3b8; word-break: break-all; margin-bottom: 10px; }
    .tbl-btn { display: flex; justify-content: space-between; align-items: center; width: 100%; background: rgba(255,255,255,0.06); border: 1px solid rgba(255,255,255,0.08); color: #e2e8f0; padding: 9px 12px; border-radius: 8px; cursor: pointer; font-size: 13px; text-align: left; }
    .tbl-btn:hover { background: rgba(255,255,255,0.14); }
    .tbl-btn.active { background: #315b43; border-color: #4ade80; color: #fff; font-weight: 700; }
    .cnt-badge { background: rgba(255,255,255,0.18); padding: 2px 8px; border-radius: 12px; font-size: 11px; }
    .back-link { margin-top: auto; color: #38bdf8; text-decoration: none; font-size: 13px; font-weight: 600; padding-top: 12px; }
    main { flex: 1; padding: 24px 28px; overflow-x: auto; }
    .top-bar { display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 12px; margin-bottom: 18px; }
    .top-bar h1 { margin: 0; font-size: 22px; color: #0f172a; }
    .sql-bar { display: flex; gap: 8px; margin-bottom: 16px; }
    .sql-bar input { flex: 1; padding: 10px 12px; border: 1px solid #cbd5e1; border-radius: 8px; font-family: monospace; font-size: 13px; background: #fff; }
    .btn { background: #315b43; color: #fff; border: none; padding: 10px 16px; border-radius: 8px; font-weight: 600; cursor: pointer; font-size: 13px; }
    .btn-sec { background: #fff; color: #334155; border: 1px solid #cbd5e1; }
    .schema-box { background: #0f172a; color: #e2e8f0; padding: 12px 14px; border-radius: 10px; font-family: monospace; font-size: 12px; white-space: pre-wrap; margin-bottom: 18px; }
    .table-wrap { background: #fff; border: 1px solid #cbd5e1; border-radius: 12px; overflow: auto; box-shadow: 0 2px 8px rgba(0,0,0,0.04); }
    table { width: 100%; border-collapse: collapse; font-size: 13px; }
    th { background: #f8fafc; color: #334155; text-align: left; padding: 10px 12px; border-bottom: 2px solid #e2e8f0; white-space: nowrap; }
    th small { display: block; color: #64748b; font-weight: 500; font-size: 10px; }
    td { padding: 9px 12px; border-bottom: 1px solid #f1f5f9; max-width: 280px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    tr:hover td { background: #f8fafc; }
    .err { background: #fee2e2; color: #b91c1c; padding: 10px 14px; border-radius: 8px; margin-bottom: 14px; font-size: 13px; }
  </style>
</head>
<body>
  <aside>
    <h2>🗄️ Base de Données</h2>
    <div class="db-path" id="dbPath">Chargement...</div>
    <div id="tableList"></div>
    <a href="/" class="back-link">← Retour à Darna Market</a>
  </aside>
  <main>
    <div class="top-bar">
      <h1 id="activeTitle">Table</h1>
      <button class="btn btn-sec" onclick="loadTable(currentTable)">🔄 Actualiser</button>
    </div>
    <div class="sql-bar">
      <input id="sqlInput" type="text" placeholder="SELECT * FROM orders;" />
      <button class="btn" onclick="runQuery()">Exécuter SQL</button>
    </div>
    <div id="errBox"></div>
    <div class="schema-box" id="schemaBox"></div>
    <div class="table-wrap" id="dataWrap"></div>
  </main>
  <script>
    let currentTable = '';
    async function loadTable(name) {
      document.getElementById('errBox').innerHTML = '';
      const q = name ? '?table=' + encodeURIComponent(name) : '';
      const res = await fetch('/api/db-inspector' + q);
      const data = await res.json();
      currentTable = data.selected;
      document.getElementById('dbPath').textContent = data.database;
      document.getElementById('activeTitle').textContent = 'Table : ' + data.selected + ' (' + data.rows.length + ' lignes)';
      document.getElementById('sqlInput').value = 'SELECT * FROM ' + data.selected + ';';
      document.getElementById('schemaBox').textContent = data.schemaSql || '';
      document.getElementById('tableList').innerHTML = data.tables.map(t =>
        '<button class="tbl-btn ' + (t.name === currentTable ? 'active' : '') + '" onclick="loadTable(\\'' + t.name + '\\')">' +
          '<span>📋 ' + t.name + '</span><span class="cnt-badge">' + t.count + '</span>' +
        '</button>'
      ).join('');
      renderRows(data.columns, data.rows);
    }
    function renderRows(columns, rows) {
      if (!rows.length) {
        document.getElementById('dataWrap').innerHTML = '<p style="padding:20px;color:#64748b;margin:0">Table vide (0 lignes).</p>';
        return;
      }
      const cols = columns && columns.length ? columns.map(c => ({ name: c.name, type: c.type, pk: c.pk })) : Object.keys(rows[0]).map(k => ({ name: k, type: '', pk: 0 }));
      const head = '<tr>' + cols.map(c => '<th>' + (c.pk ? '🔑 ' : '') + c.name + (c.type ? '<small>' + c.type + '</small>' : '') + '</th>').join('') + '</tr>';
      const body = rows.map(r => '<tr>' + cols.map(c => {
        let v = r[c.name];
        if (c.name === 'password_hash' && typeof v === 'string') v = 'scrypt:' + v.slice(0, 14) + '...';
        if (v === null || v === undefined) v = '<span style="color:#94a3b8">NULL</span>';
        else v = String(v).replace(/&/g,'&amp;').replace(/</g,'&lt;');
        return '<td title="' + String(r[c.name] ?? '').replace(/"/g,'&quot;') + '">' + v + '</td>';
      }).join('') + '</tr>').join('');
      document.getElementById('dataWrap').innerHTML = '<table><thead>' + head + '</thead><tbody>' + body + '</tbody></table>';
    }
    async function runQuery() {
      document.getElementById('errBox').innerHTML = '';
      const sql = document.getElementById('sqlInput').value;
      const res = await fetch('/api/db-inspector/query', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sql })
      });
      const data = await res.json();
      if (!res.ok) {
        document.getElementById('errBox').innerHTML = '<div class="err">' + data.error + '</div>';
        return;
      }
      document.getElementById('activeTitle').textContent = 'Résultat SQL (' + data.rows.length + ' lignes)';
      renderRows([], data.rows);
    }
    loadTable('');
  </script>
</body>
</html>`);
    }

    // Static assets (images, uploads, production bundle)
    if (req.method === 'GET' && !pathname.startsWith('/api/')) {
      if (serveStaticIfFound(pathname, res)) return;
      if (fs.existsSync(path.join(DIST_DIR, 'index.html'))) {
        if (serveStaticIfFound('/', res)) return;
      }
    }

    sendJson(res, 404, { error: 'Route non trouvée' });
  } catch (err) {
    console.error('[API Error]', err);
    sendJson(res, 500, { error: err.message || 'Erreur interne serveur SQLite' });
  }
});

if (require.main === module) {
  server.listen(PORT, () => {
    console.log(`[Darna Market SQLite API] Listening on http://localhost:${PORT}`);
    console.log(`[Darna Market SQLite DB]  ${DB_PATH}`);
  });
}

module.exports = { server };
