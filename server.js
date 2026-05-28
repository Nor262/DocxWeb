const express = require('express');
const sqlite3 = require('sqlite3').verbose();
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const { Document, Packer, Paragraph, TextRun, AlignmentType } = require('docx');
const cookieParser = require('cookie-parser');

const app = express();
const PORT = 3000;

// Middleware
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ limit: '50mb', extended: true }));
app.use(cookieParser('dms-session-secret-key-12345'));

function requireAuth(req, res, next) {
  const userCookie = req.signedCookies.user;
  if (!userCookie) {
    return res.status(401).json({ error: 'Unauthorized: Google login required.' });
  }
  try {
    req.session = { user: JSON.parse(userCookie) };
    next();
  } catch (err) {
    return res.status(401).json({ error: 'Unauthorized: Invalid session.' });
  }
}

app.use(express.static(path.join(__dirname, 'public')));

// Configure Multer for in-memory file uploads
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 50 * 1024 * 1024 } // 50MB limit
});

// Physical storage directory for documents
const DOCUMENTS_DIR = path.join(__dirname, 'documents');
if (!fs.existsSync(DOCUMENTS_DIR)) {
  fs.mkdirSync(DOCUMENTS_DIR, { recursive: true });
}

// Database Setup
const DB_PATH = path.join(__dirname, 'dms.db');
const db = new sqlite3.Database(DB_PATH, (err) => {
  if (err) {
    console.error('Database connection error:', err.message);
  } else {
    console.log('Connected to SQLite database at:', DB_PATH);
    initializeDatabase();
  }
});

// Database Helpers for Promises
function dbRun(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.run(sql, params, function(err) {
      if (err) reject(err);
      else resolve(this);
    });
  });
}

function dbGet(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.get(sql, params, (err, row) => {
      if (err) reject(err);
      else resolve(row);
    });
  });
}

function dbAll(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.all(sql, params, (err, rows) => {
      if (err) reject(err);
      else resolve(rows);
    });
  });
}

// Create tables and seed data if empty
function initializeDatabase() {
  db.all("PRAGMA table_info(documents)", (err, columns) => {
    if (err) {
      createTableAndSeed();
      return;
    }
    
    if (columns && columns.length > 0) {
      const hasBlob = columns.some(col => col.name === 'docx_blob');
      if (hasBlob) {
        console.log('Old SQLite database schema detected. Migrating to file-based storage...');
        db.run("DROP TABLE IF EXISTS documents", (err) => {
          if (err) console.error('Error dropping old table:', err);
          createTableAndSeed();
        });
      } else {
        console.log('Database already migrated to file-based storage. Running incremental migrations...');
        // Check if creator_email column exists, if not add it
        const hasCreatorEmail = columns.some(col => col.name === 'creator_email');
        if (!hasCreatorEmail) {
          console.log('[Migration] Adding creator_email column to documents table...');
          db.run("ALTER TABLE documents ADD COLUMN creator_email TEXT DEFAULT ''", (alterErr) => {
            if (alterErr) console.error('[Migration] Failed to add creator_email column:', alterErr);
            createTableAndSeed();
          });
        } else {
          createTableAndSeed();
        }
      }
    } else {
      createTableAndSeed();
    }
  });
}

// Create database table schema
function createTableAndSeed() {
  db.run(`
    CREATE TABLE IF NOT EXISTS documents (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      size_kb REAL,
      creator_email TEXT DEFAULT '',
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `, (err) => {
    if (err) {
      console.error('Table creation error:', err.message);
      return;
    }
    
    // Create google_documents mapping table
    db.run(`
      CREATE TABLE IF NOT EXISTS google_documents (
        document_id INTEGER PRIMARY KEY,
        google_file_id TEXT NOT NULL,
        FOREIGN KEY (document_id) REFERENCES documents(id) ON DELETE CASCADE
      )
    `);

    // Create document_editors table
    db.run(`
      CREATE TABLE IF NOT EXISTS document_editors (
        document_id INTEGER,
        email TEXT,
        PRIMARY KEY (document_id, email),
        FOREIGN KEY (document_id) REFERENCES documents(id) ON DELETE CASCADE
      )
    `);

    // Check if table is empty
    db.get('SELECT COUNT(*) as count FROM documents', [], (err, row) => {
      if (!err && row && row.count === 0) {
        console.log('Database empty. Seeding initial documents...');
        seedInitialDocuments();
      } else {
        console.log(`Database initialized. Current document count: ${row ? row.count : 0}`);
      }
    });
  });
}

// Seed Initial Documents
async function seedInitialDocuments() {
  console.log('Seeding initial documents is disabled. All new documents must be created through the authenticated Google Drive storage.');
}

// Generate valid DOCX buffer using npm docx
async function generateDocxBuffer(title, paragraphs, colorHex) {
  const children = [
    new Paragraph({
      alignment: AlignmentType.CENTER,
      children: [
        new TextRun({
          text: title,
          bold: true,
          size: 32, // 16pt
          font: 'Segoe UI',
          color: colorHex
        })
      ]
    }),
    new Paragraph({
      children: [
        new TextRun({
          text: '',
          size: 22
        })
      ]
    })
  ];

  paragraphs.forEach(text => {
    const lines = text.split('\n');
    lines.forEach(line => {
      children.push(
        new Paragraph({
          spacing: { after: 120 }, // 6pt space after
          lineFormatting: { lineSpacing: 276 }, // 1.15 line spacing
          children: [
            new TextRun({
              text: line,
              size: 22, // 11pt
              font: 'Segoe UI'
            })
          ]
        })
      );
    });
  });

  const doc = new Document({
    sections: [{
      properties: {},
      children: children
    }]
  });

  return Packer.toBuffer(doc);
}

// --- API ROUTES ---

// Authentication APIs
app.post('/api/auth/google', async (req, res) => {
  const { id_token } = req.body;
  if (!id_token) {
    return res.status(400).json({ error: 'Missing ID Token' });
  }

  try {
    const tokenInfoUrl = `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(id_token)}`;
    const tokenInfo = await makeRequest(tokenInfoUrl, 'GET');
    
    if (!tokenInfo || tokenInfo.error || !tokenInfo.email) {
      return res.status(401).json({ error: tokenInfo?.error_description || 'Invalid ID token' });
    }

    const email = tokenInfo.email;
    const name = tokenInfo.name || email.split('@')[0];
    const user = { email, name };

    res.cookie('user', JSON.stringify(user), {
      signed: true,
      httpOnly: true,
      maxAge: 24 * 60 * 60 * 1000 // 24 hours
    });

    res.json({ success: true, user });
  } catch (err) {
    console.error('Google Auth verification error:', err);
    res.status(500).json({ error: 'Internal verification failed' });
  }
});

app.get('/api/auth/session', (req, res) => {
  const userCookie = req.signedCookies.user;
  if (!userCookie) {
    return res.status(401).json({ error: 'Not logged in' });
  }
  try {
    const user = JSON.parse(userCookie);
    res.json(user);
  } catch (err) {
    res.status(401).json({ error: 'Invalid session' });
  }
});

app.post('/api/auth/logout', (req, res) => {
  res.clearCookie('user');
  res.json({ success: true });
});

// 1. Get list of all documents
app.get('/api/documents', requireAuth, (req, res) => {
  const userEmail = req.session.user.email;
  const sql = `
    SELECT d.id, d.name, d.size_kb, d.updated_at 
    FROM documents d
    INNER JOIN document_editors de ON d.id = de.document_id
    WHERE de.email = ?
    ORDER BY d.updated_at DESC
  `;
  db.all(sql, [userEmail], (err, rows) => {
    if (err) {
      return res.status(500).json({ error: err.message });
    }
    res.json(rows);
  });
});

// 2. Get a single document details (metadata only)
app.get('/api/documents/:id', requireAuth, (req, res) => {
  const { id } = req.params;
  db.get('SELECT id, name, size_kb, updated_at FROM documents WHERE id = ?', [id], (err, row) => {
    if (err) {
      return res.status(500).json({ error: err.message });
    }
    if (!row) {
      return res.status(404).json({ error: 'Document not found' });
    }

    res.json({
      id: row.id,
      name: row.name,
      size_kb: row.size_kb,
      updated_at: row.updated_at
    });
  });
});

app.get('/api/documents/:id/edit-url', requireAuth, async (req, res) => {
  const { id } = req.params;
  const userEmail = req.session.user.email;

  try {
    // 1. Verify user is allowed to access/edit this document
    const isEditor = await dbGet(
      'SELECT 1 FROM document_editors WHERE document_id = ? AND email = ?',
      [id, userEmail]
    );
    if (!isEditor) {
      return res.status(403).json({ error: 'Forbidden: You do not have access to this document' });
    }

    // 2. Fetch the google file id
    const row = await dbGet(
      'SELECT google_file_id FROM google_documents WHERE document_id = ?',
      [id]
    );
    if (!row) {
      return res.status(404).json({ error: 'Google file mapping not found' });
    }

    const googleFileId = row.google_file_id;
    res.json({
      google_file_id: googleFileId,
      edit_url: `https://docs.google.com/document/d/${googleFileId}/edit`
    });
  } catch (err) {
    console.error('Error fetching edit-url:', err);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

// Sharing APIs

// 1. Get current editors
app.get('/api/documents/:id/editors', requireAuth, async (req, res) => {
  const { id } = req.params;
  const userEmail = req.session.user.email;

  try {
    // Verify current user is editor
    const isEditor = await dbGet(
      'SELECT 1 FROM document_editors WHERE document_id = ? AND email = ?',
      [id, userEmail]
    );
    if (!isEditor) {
      return res.status(403).json({ error: 'Forbidden: You do not have access to this document' });
    }

    const editors = await dbAll(
      'SELECT email FROM document_editors WHERE document_id = ?',
      [id]
    );
    res.json(editors.map(e => e.email));
  } catch (err) {
    console.error('Error fetching editors:', err);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

// 2. Add an editor
app.post('/api/documents/:id/editors', requireAuth, async (req, res) => {
  const { id } = req.params;
  const { email } = req.body;
  const userEmail = req.session.user.email;

  if (!email || !email.includes('@')) {
    return res.status(400).json({ error: 'Email không hợp lệ' });
  }

  try {
    // Verify current user is editor
    const isEditor = await dbGet(
      'SELECT 1 FROM document_editors WHERE document_id = ? AND email = ?',
      [id, userEmail]
    );
    if (!isEditor) {
      return res.status(403).json({ error: 'Forbidden: You do not have access to this document' });
    }

    // Check if already an editor
    const existing = await dbGet(
      'SELECT 1 FROM document_editors WHERE document_id = ? AND email = ?',
      [id, email]
    );
    if (existing) {
      return res.status(400).json({ error: 'Người dùng này đã có quyền truy cập' });
    }

    // Get google file ID
    const mapping = await dbGet(
      'SELECT google_file_id FROM google_documents WHERE document_id = ?',
      [id]
    );
    if (!mapping) {
      return res.status(404).json({ error: 'Google mapping details not found' });
    }

    const googleFileId = mapping.google_file_id;
    const drive = await getDriveInstance();

    // Call Google API to grant permission
    console.log(`[Google Share] Granting writer permission to ${email} for file ${googleFileId}...`);
    await drive.permissions.create({
      fileId: googleFileId,
      requestBody: {
        role: 'writer',
        type: 'user',
        emailAddress: email
      }
    });

    // Save to SQLite
    await dbRun(
      'INSERT INTO document_editors (document_id, email) VALUES (?, ?)',
      [id, email]
    );

    res.json({ success: true, message: 'Đã cấp quyền chỉnh sửa thành công!' });
  } catch (err) {
    console.error('Error adding editor:', err);
    res.status(500).json({ error: 'Failed to add editor: ' + err.message });
  }
});

// 3. Remove an editor
app.delete('/api/documents/:id/editors/:email', requireAuth, async (req, res) => {
  const { id, email } = req.params;
  const userEmail = req.session.user.email;

  try {
    // Verify current user is editor
    const isEditor = await dbGet(
      'SELECT 1 FROM document_editors WHERE document_id = ? AND email = ?',
      [id, userEmail]
    );
    if (!isEditor) {
      return res.status(403).json({ error: 'Forbidden: You do not have access to this document' });
    }

    // Check editor count to prevent removing the last editor
    const editors = await dbAll(
      'SELECT email FROM document_editors WHERE document_id = ?',
      [id]
    );
    if (editors.length <= 1) {
      return res.status(400).json({ error: 'Không thể xóa thành viên duy nhất của tài liệu này!' });
    }

    // Get google file ID
    const mapping = await dbGet(
      'SELECT google_file_id FROM google_documents WHERE document_id = ?',
      [id]
    );
    if (!mapping) {
      return res.status(404).json({ error: 'Google mapping details not found' });
    }

    const googleFileId = mapping.google_file_id;
    const drive = await getDriveInstance();

    // Retrieve permission ID for this email on Google Drive
    console.log(`[Google Share] Finding permission ID for email ${email}...`);
    const permissionsList = await drive.permissions.list({
      fileId: googleFileId,
      fields: 'permissions(id, emailAddress)'
    });

    const permission = permissionsList.data.permissions.find(
      p => p.emailAddress && p.emailAddress.toLowerCase() === email.toLowerCase()
    );

    if (permission) {
      console.log(`[Google Share] Deleting permission ID ${permission.id} on Google Drive...`);
      await drive.permissions.delete({
        fileId: googleFileId,
        permissionId: permission.id
      });
    } else {
      console.warn('[Google Share] Permission not found on Drive, continuing to delete from SQLite.');
    }

    // Remove from SQLite
    await dbRun(
      'DELETE FROM document_editors WHERE document_id = ? AND email = ?',
      [id, email]
    );

    res.json({ success: true, message: 'Đã gỡ quyền chỉnh sửa thành công!' });
  } catch (err) {
    console.error('Error removing editor:', err);
    res.status(500).json({ error: 'Failed to remove editor: ' + err.message });
  }
});


// 3. Download DOCX file from Google Drive central folder
app.get('/api/documents/:id/download', requireAuth, async (req, res) => {
  const { id } = req.params;
  const userEmail = req.session.user.email;

  try {
    // 1. Verify user permission
    const isEditor = await dbGet(
      'SELECT 1 FROM document_editors WHERE document_id = ? AND email = ?',
      [id, userEmail]
    );
    if (!isEditor) {
      return res.status(403).json({ error: 'Forbidden: You do not have access to this document' });
    }

    // 2. Fetch document name and google file ID
    const row = await dbGet(
      `SELECT d.name, gd.google_file_id 
       FROM documents d 
       INNER JOIN google_documents gd ON d.id = gd.document_id 
       WHERE d.id = ?`,
      [id]
    );

    if (!row) {
      return res.status(404).json({ error: 'Document or Google Drive file mapping not found' });
    }

    const { name, google_file_id } = row;
    const drive = await getDriveInstance();

    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(name)}"`);

    console.log(`[Google Download] Exporting file ID ${google_file_id} from Drive as DOCX...`);
    const driveResponse = await drive.files.export({
      fileId: google_file_id,
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    }, { responseType: 'stream' });

    driveResponse.data.on('error', (err) => {
      console.error('[Google Download] Stream error:', err);
    });

    driveResponse.data.pipe(res);
  } catch (err) {
    console.error('Error exporting/downloading document:', err);
    if (!res.headersSent) {
      res.status(500).json({ error: 'Failed to download document: ' + err.message });
    }
  }
});

// 3b. Get server local network IP address (for ONLYOFFICE container network resolution)
app.get('/api/server-info', (req, res) => {
  const os = require('os');
  let localIp = '127.0.0.1';
  const interfaces = os.networkInterfaces();
  for (const name of Object.keys(interfaces)) {
    for (const iface of interfaces[name]) {
      if (iface.family === 'IPv4' && !iface.internal) {
        localIp = iface.address;
        break;
      }
    }
    if (localIp !== '127.0.0.1') break;
  }
  res.json({ localIp, port: PORT });
});

// 4. Create a new document in the system
app.post('/api/documents/create', requireAuth, async (req, res) => {
  let { name } = req.body;
  if (!name) {
    name = 'Tài liệu mới.docx';
  }
  if (!name.endsWith('.docx')) {
    name += '.docx';
  }

  const title = name.replace('.docx', '').toUpperCase();
  const content = [
    'Chào mừng bạn đến với tài liệu mới được tạo trên hệ thống DMS!',
    'Bạn có thể soạn thảo, chỉnh sửa, chèn bảng, định dạng văn bản trực tiếp tại đây.',
    'Bấm nút "Lưu vào hệ thống" ở góc trên bên phải để đồng bộ thay đổi lên máy chủ.'
  ];
  const colorHex = '107c41'; // Microsoft Word/Excel Green theme

  try {
    const docxBuffer = await generateDocxBuffer(title, content, colorHex);
    const sizeKb = (docxBuffer.length / 1024).toFixed(2);
    const creatorEmail = req.session.user.email;

    // 1. Get Drive instance and ensure folder exists
    const drive = await getDriveInstance();
    const folderId = await ensureStorageFolderExists();

    if (!folderId) {
      return res.status(500).json({ error: 'Google Drive storage is not configured or authenticated' });
    }

    // 2. Upload to Google Drive and convert to Google Docs format
    const { Readable } = require('stream');
    const fileMetadata = {
      name: name.replace('.docx', ''), // title on Drive without extension
      mimeType: 'application/vnd.google-apps.document',
      parents: [folderId]
    };
    const media = {
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      body: Readable.from(docxBuffer)
    };

    console.log('[Google Create] Uploading to central folder on Drive...');
    const driveResponse = await drive.files.create({
      requestBody: fileMetadata,
      media: media,
      fields: 'id'
    });

    const googleFileId = driveResponse.data.id;
    console.log(`[Google Create] File created on Drive. ID: ${googleFileId}`);

    // 3. Share the file with creator (Gmail address)
    await drive.permissions.create({
      fileId: googleFileId,
      requestBody: {
        role: 'writer',
        type: 'user',
        emailAddress: creatorEmail
      }
    });
    console.log(`[Google Create] Shared file ${googleFileId} with creator ${creatorEmail}`);

    // 4. Save metadata to SQLite
    const docResult = await dbRun(
      'INSERT INTO documents (name, size_kb, creator_email) VALUES (?, ?, ?)',
      [name, sizeKb, creatorEmail]
    );
    const docId = docResult.lastID;

    await dbRun(
      'INSERT INTO google_documents (document_id, google_file_id) VALUES (?, ?)',
      [docId, googleFileId]
    );

    await dbRun(
      'INSERT INTO document_editors (document_id, email) VALUES (?, ?)',
      [docId, creatorEmail]
    );

    res.status(201).json({
      id: docId,
      name: name,
      size_kb: sizeKb,
      updated_at: new Date().toISOString()
    });
  } catch (err) {
    console.error('Error creating document on Drive/SQLite:', err);
    res.status(500).json({ error: 'Failed to create document: ' + err.message });
  }
});

// 4.1 Upload a docx document
app.post('/api/documents/upload', requireAuth, upload.single('file'), async (req, res) => {
  if (!req.file) {
    return res.status(400).json({ error: 'Không tìm thấy tệp tải lên' });
  }

  const name = req.file.originalname;
  if (!name.endsWith('.docx')) {
    return res.status(400).json({ error: 'Hệ thống chỉ chấp nhận tệp định dạng .docx' });
  }

  const docxBuffer = req.file.buffer;
  const sizeKb = (docxBuffer.length / 1024).toFixed(2);
  const creatorEmail = req.session.user.email;

  try {
    // 1. Get Drive instance and ensure folder exists
    const drive = await getDriveInstance();
    const folderId = await ensureStorageFolderExists();

    if (!folderId) {
      return res.status(500).json({ error: 'Google Drive storage is not configured or authenticated' });
    }

    // 2. Upload to Google Drive and convert to Google Docs format
    const { Readable } = require('stream');
    const fileMetadata = {
      name: name.replace('.docx', ''), // title on Drive without extension
      mimeType: 'application/vnd.google-apps.document',
      parents: [folderId]
    };
    const media = {
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      body: Readable.from(docxBuffer)
    };

    console.log('[Google Upload] Uploading to central folder on Drive...');
    const driveResponse = await drive.files.create({
      requestBody: fileMetadata,
      media: media,
      fields: 'id'
    });

    const googleFileId = driveResponse.data.id;
    console.log(`[Google Upload] File uploaded on Drive. ID: ${googleFileId}`);

    // 3. Share the file with creator (Gmail address)
    await drive.permissions.create({
      fileId: googleFileId,
      requestBody: {
        role: 'writer',
        type: 'user',
        emailAddress: creatorEmail
      }
    });
    console.log(`[Google Upload] Shared file ${googleFileId} with creator ${creatorEmail}`);

    // 4. Save metadata to SQLite
    const docResult = await dbRun(
      'INSERT INTO documents (name, size_kb, creator_email) VALUES (?, ?, ?)',
      [name, sizeKb, creatorEmail]
    );
    const docId = docResult.lastID;

    await dbRun(
      'INSERT INTO google_documents (document_id, google_file_id) VALUES (?, ?)',
      [docId, googleFileId]
    );

    await dbRun(
      'INSERT INTO document_editors (document_id, email) VALUES (?, ?)',
      [docId, creatorEmail]
    );

    res.status(201).json({
      id: docId,
      name: name,
      size_kb: sizeKb,
      updated_at: new Date().toISOString()
    });
  } catch (err) {
    console.error('Error uploading document to Drive/SQLite:', err);
    res.status(500).json({ error: 'Failed to upload document: ' + err.message });
  }
});

// 5. Delete document from system
app.delete('/api/documents/:id', requireAuth, async (req, res) => {
  const { id } = req.params;
  const userEmail = req.session.user.email;

  try {
    // 1. Check if user is in document_editors
    const isEditor = await dbGet(
      'SELECT 1 FROM document_editors WHERE document_id = ? AND email = ?',
      [id, userEmail]
    );
    if (!isEditor) {
      return res.status(403).json({ error: 'Forbidden: You do not have permission to delete this document' });
    }

    // 2. Retrieve google_file_id
    const mapping = await dbGet(
      'SELECT google_file_id FROM google_documents WHERE document_id = ?',
      [id]
    );

    // 3. Delete file from Google Drive (if mapping exists)
    if (mapping && mapping.google_file_id) {
      try {
        const drive = await getDriveInstance();
        console.log(`[Google Delete] Deleting file ${mapping.google_file_id} from Drive...`);
        await drive.files.delete({
          fileId: mapping.google_file_id
        });
      } catch (driveErr) {
        console.warn('[Google Delete] Failed to delete file from Drive (might already be deleted):', driveErr.message);
      }
    }

    // 4. Delete from SQLite tables
    const result = await dbRun('DELETE FROM documents WHERE id = ?', [id]);
    if (result.changes === 0) {
      return res.status(404).json({ error: 'Document not found' });
    }

    res.json({ success: true, message: 'Xóa tài liệu thành công!' });
  } catch (err) {
    console.error('Error deleting document:', err);
    res.status(500).json({ error: 'Failed to delete document: ' + err.message });
  }
});

// --- WOPI PROTOCOL ENDPOINTS ---

// 1. CheckFileInfo (Retrieves metadata about the document)
app.get('/wopi/files/:id', (req, res) => {
  const { id } = req.params;
  const token = req.query.access_token;
  
  console.log(`[WOPI CheckFileInfo] File ID: ${id}, Token: ${token}`);
  
  if (!token) {
    return res.status(401).send('Unauthorized: Missing access_token');
  }

  db.get('SELECT name, size_kb FROM documents WHERE id = ?', [id], (err, row) => {
    if (err) {
      console.error('[WOPI CheckFileInfo] DB Error:', err);
      return res.status(500).send('Internal Server Error');
    }
    if (!row) {
      return res.status(404).send('File not found');
    }

    const docxPath = path.join(DOCUMENTS_DIR, `${id}.docx`);
    let sizeBytes = 0;
    if (fs.existsSync(docxPath)) {
      sizeBytes = fs.statSync(docxPath).size;
    }

    const fileInfo = {
      BaseFileName: row.name,
      OwnerId: 'admin',
      Size: sizeBytes,
      UserId: 'admin',
      UserFriendlyName: 'Administrator',
      ReadOnly: false,
      SupportsUpdate: true,
      UserCanWrite: true,
      SupportsLocks: false
    };

    res.setHeader('Content-Type', 'application/json');
    res.json(fileInfo);
  });
});

// 2. GetFile (Retrieves the binary content of the file)
app.get('/wopi/files/:id/contents', (req, res) => {
  const { id } = req.params;
  const token = req.query.access_token;
  
  console.log(`[WOPI GetFile] File ID: ${id}, Token: ${token}`);

  if (!token) {
    return res.status(401).send('Unauthorized: Missing access_token');
  }

  const docxPath = path.join(DOCUMENTS_DIR, `${id}.docx`);
  if (!fs.existsSync(docxPath)) {
    return res.status(404).send('File contents not found');
  }

  res.setHeader('Content-Type', 'application/octet-stream');
  res.sendFile(docxPath);
});

// 3. PutFile (Updates the binary content of the file from WOPI Client)
app.post('/wopi/files/:id/contents', (req, res) => {
  const { id } = req.params;
  const token = req.query.access_token;
  
  console.log(`[WOPI PutFile] File ID: ${id}, Token: ${token}`);

  if (!token) {
    return res.status(401).send('Unauthorized: Missing access_token');
  }

  const chunks = [];
  req.on('data', chunk => chunks.push(chunk));
  req.on('end', () => {
    const docxBlob = Buffer.concat(chunks);
    const docxPath = path.join(DOCUMENTS_DIR, `${id}.docx`);
    const sizeKb = (docxBlob.length / 1024).toFixed(2);
    
    try {
      fs.writeFileSync(docxPath, docxBlob);
      
      db.run(
        `UPDATE documents 
         SET size_kb = ?, updated_at = CURRENT_TIMESTAMP 
         WHERE id = ?`,
        [sizeKb, id],
        function(err) {
          if (err) {
            console.error('[WOPI PutFile] DB Update Error:', err);
            return res.status(500).send('Failed to update file contents via WOPI');
          }
          console.log(`[WOPI Host] File ID ${id} successfully updated via PutFile API. Size: ${sizeKb} KB`);
          res.sendStatus(200);
        }
      );
    } catch (writeErr) {
      console.error('[WOPI PutFile] Error writing physical file:', writeErr);
      res.status(500).send('Failed to write file');
    }
  });
});

// --- ONLYOFFICE PROTOCOL INTEGRATION ---

const http = require('http');
const https = require('https');

// Helper to download edited file from ONLYOFFICE Document Server and save to disk
function downloadAndSaveFromOnlyOffice(fileUrl, docId, callback) {
  const client = fileUrl.startsWith('https') ? https : http;
  client.get(fileUrl, (response) => {
    if (response.statusCode !== 200) {
      return callback(new Error(`Failed to download ONLYOFFICE document: HTTP ${response.statusCode}`));
    }
    const chunks = [];
    response.on('data', (chunk) => chunks.push(chunk));
    response.on('end', () => {
      const buffer = Buffer.concat(chunks);
      const sizeKb = (buffer.length / 1024).toFixed(2);
      
      const docxPath = path.join(DOCUMENTS_DIR, `${docId}.docx`);

      try {
        fs.writeFileSync(docxPath, buffer);
        
        db.run(
          `UPDATE documents 
           SET size_kb = ?, updated_at = CURRENT_TIMESTAMP 
           WHERE id = ?`,
          [sizeKb, docId],
          (err) => {
            callback(err, sizeKb);
          }
        );
      } catch (writeErr) {
        console.error('[ONLYOFFICE Callback] Error writing physical file:', writeErr);
        callback(writeErr);
      }
    });
  }).on('error', (err) => {
    callback(err);
  });
}

// ONLYOFFICE Document Server Callback API
app.post('/api/onlyoffice/callback', (req, res) => {
  const docId = req.query.id;
  const { status, url } = req.body;
  
  console.log(`[ONLYOFFICE Callback] Request received. Doc ID: ${docId}, Status: ${status}`);
  
  // Status 2: Document is ready for saving (edited and closed/saved)
  if (status === 2 && url) {
    console.log(`[ONLYOFFICE Callback] Document edited. Downloading new file content from: ${url}`);
    downloadAndSaveFromOnlyOffice(url, docId, (err, sizeKb) => {
      if (err) {
        console.error('[ONLYOFFICE Callback] Error downloading/saving file:', err);
        return res.json({ error: 1, message: err.message });
      }
      console.log(`[ONLYOFFICE Callback] File ID ${docId} successfully updated. New Size: ${sizeKb} KB`);
      res.json({ error: 0 }); // 0 means no error in ONLYOFFICE spec
    });
  } else {
    // Other statuses (e.g. 1: user starts editing, 4: closed with no changes, etc.)
    res.json({ error: 0 });
  }
});

// --- GOOGLE DOCS INTEGRATION ---

const CREDENTIALS_PATH = path.join(__dirname, 'google-oauth-credentials.json');

const { google } = require('googleapis');

let googleCredentials = {
  client_id: '',
  client_secret: '',
  access_token: '',
  refresh_token: '',
  expiry_date: 0,
  storage_folder_id: ''
};

async function getDriveInstance() {
  const token = await getValidAccessToken();
  const auth = new google.auth.OAuth2(
    googleCredentials.client_id,
    googleCredentials.client_secret
  );
  auth.setCredentials({
    access_token: token
  });
  return google.drive({ version: 'v3', auth });
}

async function ensureStorageFolderExists() {
  if (!googleCredentials.access_token) return null;
  
  if (googleCredentials.storage_folder_id) {
    return googleCredentials.storage_folder_id;
  }

  try {
    const drive = await getDriveInstance();
    console.log('[Google Folder] Checking if DMS_Storage folder exists...');
    
    const response = await drive.files.list({
      q: "name = 'DMS_Storage' and mimeType = 'application/vnd.google-apps.folder' and trashed = false",
      fields: 'files(id, name)',
      spaces: 'drive'
    });
    
    let folderId;
    if (response.data.files && response.data.files.length > 0) {
      folderId = response.data.files[0].id;
      console.log(`[Google Folder] DMS_Storage folder found. ID: ${folderId}`);
    } else {
      console.log('[Google Folder] DMS_Storage folder not found. Creating a new one...');
      const fileMetadata = {
        name: 'DMS_Storage',
        mimeType: 'application/vnd.google-apps.folder'
      };
      const folder = await drive.files.create({
        resource: fileMetadata,
        fields: 'id'
      });
      folderId = folder.data.id;
      console.log(`[Google Folder] Created new DMS_Storage folder. ID: ${folderId}`);
    }
    
    googleCredentials.storage_folder_id = folderId;
    saveCredentialsToFile();
    return folderId;
  } catch (err) {
    console.error('[Google Folder] Error ensuring storage folder exists:', err);
    throw err;
  }
}

// Load saved Google OAuth credentials & tokens on startup
if (fs.existsSync(CREDENTIALS_PATH)) {
  try {
    const saved = JSON.parse(fs.readFileSync(CREDENTIALS_PATH, 'utf8'));
    googleCredentials = { ...googleCredentials, ...saved };
    console.log('[Google Integration] Loaded saved Google OAuth credentials & tokens.');
    if (googleCredentials.access_token) {
      setTimeout(() => {
        ensureStorageFolderExists().catch(err => console.error('[Google Folder] Startup setup failed:', err));
      }, 1000);
    }
  } catch (err) {
    console.error('[Google Integration] Failed to load saved credentials:', err);
  }
}

function saveCredentialsToFile() {
  try {
    fs.writeFileSync(CREDENTIALS_PATH, JSON.stringify(googleCredentials, null, 2), 'utf8');
  } catch (err) {
    console.error('[Google Integration] Failed to save credentials to file:', err);
  }
}

// HTTP Request Helper using native https module
function makeRequest(url, method, headers = {}, body = null, isBinary = false) {
  return new Promise((resolve, reject) => {
    const urlObj = new URL(url);
    const options = {
      method: method,
      hostname: urlObj.hostname,
      path: urlObj.pathname + urlObj.search,
      headers: headers
    };

    const req = https.request(options, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => {
        const buffer = Buffer.concat(chunks);
        if (res.statusCode >= 200 && res.statusCode < 300) {
          if (isBinary) {
            resolve(buffer);
          } else {
            try {
              resolve(JSON.parse(buffer.toString('utf8')));
            } catch (e) {
              resolve(buffer.toString('utf8'));
            }
          }
        } else {
          try {
            const errJson = JSON.parse(buffer.toString('utf8'));
            reject(new Error(errJson.error_description || errJson.error?.message || `HTTP Error ${res.statusCode}`));
          } catch (e) {
            reject(new Error(`HTTP Error ${res.statusCode}: ${buffer.toString('utf8')}`));
          }
        }
      });
    });

    req.on('error', (err) => reject(err));

    if (body) {
      if (typeof body === 'string') {
        req.write(body);
      } else if (Buffer.isBuffer(body)) {
        req.write(body);
      } else {
        req.write(JSON.stringify(body));
      }
    }
    req.end();
  });
}

function fetchPost(url, data, headers = {}) {
  const mergedHeaders = {
    'Content-Type': 'application/json',
    ...headers
  };
  return makeRequest(url, 'POST', mergedHeaders, data);
}

async function getValidAccessToken() {
  if (!googleCredentials.access_token) {
    throw new Error('Chưa kết nối tài khoản Google.');
  }

  if (Date.now() > (googleCredentials.expiry_date - 60000)) {
    if (!googleCredentials.refresh_token) {
      throw new Error('Hết hạn truy cập và không có mã làm mới (refresh token). Hãy kết nối lại.');
    }

    console.log('[Google Integration] Access token expired, refreshing...');
    try {
      const tokenResponse = await fetchPost('https://oauth2.googleapis.com/token', {
        client_id: googleCredentials.client_id,
        client_secret: googleCredentials.client_secret,
        refresh_token: googleCredentials.refresh_token,
        grant_type: 'refresh_token'
      });

      if (tokenResponse.error) {
        throw new Error(tokenResponse.error_description || tokenResponse.error);
      }

      googleCredentials.access_token = tokenResponse.access_token;
      googleCredentials.expiry_date = Date.now() + (tokenResponse.expires_in * 1000);
      saveCredentialsToFile();
      console.log('[Google Integration] Access token successfully refreshed.');
    } catch (refreshErr) {
      console.error('[Google Integration] Failed to refresh token:', refreshErr);
      throw refreshErr;
    }
  }

  return googleCredentials.access_token;
}

// 1. Save Google API credentials
app.post('/api/google/config', (req, res) => {
  const { client_id, client_secret } = req.body;
  if (!client_id || !client_secret) {
    return res.status(400).json({ error: 'Thiếu client_id hoặc client_secret' });
  }
  googleCredentials.client_id = client_id;
  googleCredentials.client_secret = client_secret;
  saveCredentialsToFile();
  res.json({ success: true });
});

// 2. Get current configuration status
app.get('/api/google/status', (req, res) => {
  res.json({
    configured: !!(googleCredentials.client_id && googleCredentials.client_secret),
    authenticated: !!googleCredentials.access_token,
    client_id: googleCredentials.client_id
  });
});

// 3. Clear authorization (Logout)
app.post('/api/google/logout', (req, res) => {
  googleCredentials.access_token = '';
  googleCredentials.refresh_token = '';
  googleCredentials.expiry_date = 0;
  saveCredentialsToFile();
  res.json({ success: true });
});

// 4. Generate Google OAuth authentication URL
app.get('/api/google/auth-url', (req, res) => {
  if (!googleCredentials.client_id) {
    return res.status(400).json({ error: 'Chưa cấu hình Google Client ID.' });
  }
  
  const host = req.get('host');
  const protocol = req.headers['x-forwarded-proto'] || req.protocol;
  const redirectUri = `${protocol}://${host}/api/google/callback`;
  
  const authUrl = `https://accounts.google.com/o/oauth2/v2/auth?` + 
    `client_id=${encodeURIComponent(googleCredentials.client_id)}` +
    `&redirect_uri=${encodeURIComponent(redirectUri)}` +
    `&response_type=code` +
    `&scope=${encodeURIComponent('https://www.googleapis.com/auth/drive.file')}` +
    `&access_type=offline` +
    `&prompt=consent`;
    
  res.json({ authUrl });
});

// 5. OAuth callback handler
app.get('/api/google/callback', async (req, res) => {
  const { code } = req.query;
  if (!code) {
    return res.status(400).send('Thiếu authorization code');
  }

  const host = req.get('host');
  const protocol = req.headers['x-forwarded-proto'] || req.protocol;
  const redirectUri = `${protocol}://${host}/api/google/callback`;

  try {
    const tokenResponse = await fetchPost('https://oauth2.googleapis.com/token', {
      code,
      client_id: googleCredentials.client_id,
      client_secret: googleCredentials.client_secret,
      redirect_uri: redirectUri,
      grant_type: 'authorization_code'
    });

    if (tokenResponse.error) {
      throw new Error(tokenResponse.error_description || tokenResponse.error);
    }

    googleCredentials.access_token = tokenResponse.access_token;
    if (tokenResponse.refresh_token) {
      googleCredentials.refresh_token = tokenResponse.refresh_token;
    }
    googleCredentials.expiry_date = Date.now() + (tokenResponse.expires_in * 1000);
    saveCredentialsToFile();

    // Trigger storage folder setup
    ensureStorageFolderExists().catch(err => console.error('[Google Folder] Setup failed:', err));

    res.send(`
      <script>
        window.opener && window.opener.postMessage('google-auth-success', '*');
        window.close();
      </script>
      <h2 style="font-family: sans-serif; text-align: center; color: #107c41; margin-top: 100px;">Đăng nhập Google thành công! Cửa sổ này đang đóng...</h2>
    `);
  } catch (err) {
    console.error('Error exchanging code for tokens:', err);
    res.status(500).send(`Xác thực thất bại: ${err.message}`);
  }
});

// 6. Upload local DOCX to Google Drive and convert to Google Doc
app.post('/api/google/sync-to-drive/:id', async (req, res) => {
  const { id } = req.params;

  try {
    const accessToken = await getValidAccessToken();

    db.get('SELECT google_file_id FROM google_documents WHERE document_id = ?', [id], async (err, row) => {
      if (err) return res.status(500).json({ error: err.message });

      const docxPath = path.join(DOCUMENTS_DIR, `${id}.docx`);
      if (!fs.existsSync(docxPath)) {
        return res.status(404).json({ error: 'Không tìm thấy tệp gốc trên server' });
      }

      if (row) {
        const fileId = row.google_file_id;
        return res.json({
          google_file_id: fileId,
          edit_url: `https://docs.google.com/document/d/${fileId}/edit`
        });
      }

      const docxBuffer = fs.readFileSync(docxPath);
      if (docxBuffer.length < 500) {
        return res.status(400).json({ error: 'Tệp tin .docx không hợp lệ hoặc đã bị lỗi (kích thước quá nhỏ, chỉ ' + docxBuffer.length + ' bytes). Vui lòng kiểm tra lại tệp tin hoặc tải lên một tệp tin .docx thực tế.' });
      }

      db.get('SELECT name FROM documents WHERE id = ?', [id], async (dbErr, docRow) => {
        if (dbErr || !docRow) {
          return res.status(404).json({ error: 'Không tìm thấy siêu dữ liệu tài liệu' });
        }

        const fileName = docRow.name.replace('.docx', '');

        try {
          const boundary = '-------314159265358979323846';
          const delimiter = `\r\n--${boundary}\r\n`;
          const closeDelimiter = `\r\n--${boundary}--\r\n`;

          const metadata = {
            name: `DMS_${id}_${fileName}`,
            mimeType: 'application/vnd.google-apps.document'
          };

          const multipartRequestBody = Buffer.concat([
            Buffer.from(delimiter + 'Content-Type: application/json; charset=UTF-8\r\n\r\n' + JSON.stringify(metadata) + '\r\n'),
            Buffer.from(delimiter + 'Content-Type: application/vnd.openxmlformats-officedocument.wordprocessingml.document\r\n\r\n'),
            docxBuffer,
            Buffer.from(closeDelimiter)
          ]);

          const uploadUrl = 'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart';
          const uploadResult = await makeRequest(uploadUrl, 'POST', {
            'Authorization': `Bearer ${accessToken}`,
            'Content-Type': `multipart/related; boundary=${boundary}`,
            'Content-Length': multipartRequestBody.length
          }, multipartRequestBody);

          const googleFileId = uploadResult.id;

          db.run(
            'INSERT OR REPLACE INTO google_documents (document_id, google_file_id) VALUES (?, ?)',
            [id, googleFileId],
            (insertErr) => {
              if (insertErr) {
                console.error('[Google Sync] DB insert error:', insertErr);
              }
              res.json({
                google_file_id: googleFileId,
                edit_url: `https://docs.google.com/document/d/${googleFileId}/edit`
              });
            }
          );
        } catch (uploadErr) {
          console.error('[Google Sync] Upload error:', uploadErr);
          let userFriendlyMsg = uploadErr.message;
          if (uploadErr.message.includes('Conversion of the uploaded content to the requested output type is not supported')) {
            userFriendlyMsg = 'Google Drive không thể chuyển đổi tệp tin này sang Google Docs. Nguyên nhân phổ biến: tệp tin .docx bị lỗi cấu trúc, trống hoặc được tạo thủ công bằng cách đổi tên đuôi file khác sang .docx. Vui lòng thử lại với một tệp tin .docx hợp lệ.';
          }
          res.status(500).json({ error: userFriendlyMsg });
        }
      });
    });
  } catch (authErr) {
    res.status(401).json({ error: authErr.message });
  }
});

// 7. Sync Google Doc content back to server as DOCX
app.post('/api/google/sync-from-drive/:id', async (req, res) => {
  const { id } = req.params;

  try {
    const accessToken = await getValidAccessToken();

    db.get('SELECT google_file_id FROM google_documents WHERE document_id = ?', [id], async (err, row) => {
      if (err) return res.status(500).json({ error: err.message });
      if (!row) {
        return res.status(404).json({ error: 'Tài liệu chưa được đẩy lên Google Drive' });
      }

      const fileId = row.google_file_id;
      const exportUrl = `https://www.googleapis.com/drive/v3/files/${fileId}/export?mimeType=application/vnd.openxmlformats-officedocument.wordprocessingml.document`;

      try {
        console.log(`[Google Sync] Exporting file ID ${fileId} from Drive as DOCX...`);
        const docxBuffer = await makeRequest(exportUrl, 'GET', {
          'Authorization': `Bearer ${accessToken}`
        }, null, true);

        const docxPath = path.join(DOCUMENTS_DIR, `${id}.docx`);
        fs.writeFileSync(docxPath, docxBuffer);

        const sizeKb = (docxBuffer.length / 1024).toFixed(2);

        db.run(
          `UPDATE documents 
           SET size_kb = ?, updated_at = CURRENT_TIMESTAMP 
           WHERE id = ?`,
          [sizeKb, id],
          (dbErr) => {
            if (dbErr) {
              console.error('[Google Sync] DB Update Error:', dbErr);
              return res.status(500).json({ error: 'Failed to update metadata' });
            }
            console.log(`[Google Sync] File ID ${id} successfully synced from Google Docs. Size: ${sizeKb} KB`);
            res.json({
              success: true,
              size_kb: sizeKb,
              updated_at: new Date().toISOString()
            });
          }
        );
      } catch (exportErr) {
        console.error('[Google Sync] Export error:', exportErr);
        res.status(500).json({ error: exportErr.message });
      }
    });
  } catch (authErr) {
    res.status(401).json({ error: authErr.message });
  }
});

// 8. Delete Google Drive file and clean up mapping record
app.post('/api/google/cleanup/:id', async (req, res) => {
  const { id } = req.params;

  try {
    const accessToken = await getValidAccessToken();

    db.get('SELECT google_file_id FROM google_documents WHERE document_id = ?', [id], async (err, row) => {
      if (err) return res.status(500).json({ error: err.message });
      if (!row) {
        return res.json({ success: true, message: 'Không có file cần dọn dẹp' });
      }

      const fileId = row.google_file_id;
      const deleteUrl = `https://www.googleapis.com/drive/v3/files/${fileId}`;

      try {
        console.log(`[Google Cleanup] Deleting file ID ${fileId} from Drive...`);
        await makeRequest(deleteUrl, 'DELETE', {
          'Authorization': `Bearer ${accessToken}`
        });

        db.run('DELETE FROM google_documents WHERE document_id = ?', [id], (dbErr) => {
          res.json({ success: true, message: 'Google Drive temporary file cleaned up successfully' });
        });
      } catch (deleteErr) {
        console.warn('[Google Cleanup] Delete error or file not found on Drive:', deleteErr.message);
        db.run('DELETE FROM google_documents WHERE document_id = ?', [id], () => {
          res.json({ success: true, message: 'Google Drive record cleared' });
        });
      }
    });
  } catch (authErr) {
    res.status(401).json({ error: authErr.message });
  }
});

// Fallback to static folder
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// Start Server
app.listen(PORT, () => {
  console.log(`\n======================================================`);
  console.log(` DMS Server is running on: http://localhost:${PORT}`);
  console.log(` SQLite Database: ${DB_PATH}`);
  console.log(` Documents Folder: ${DOCUMENTS_DIR}`);
  console.log(`======================================================\n`);
});
