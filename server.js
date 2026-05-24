const express = require('express');
const sqlite3 = require('sqlite3').verbose();
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const { Document, Packer, Paragraph, TextRun, AlignmentType } = require('docx');

const app = express();
const PORT = 3000;

// Middleware
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ limit: '50mb', extended: true }));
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
        console.log('Database already migrated to file-based storage.');
        // Ensure table is created if empty
        createTableAndSeed();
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
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `, (err) => {
    if (err) {
      console.error('Table creation error:', err.message);
      return;
    }
    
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
  const initialDocs = [
    {
      name: 'Báo cáo doanh thu Q1 - Năm 2026.docx',
      title: 'BÁO CÁO DOANH THU QUÝ 1 - NĂM 2026',
      content: [
        'Tài liệu này trình bày chi tiết kết quả kinh doanh và hoạt động tài chính trong Quý 1 năm 2026 của toàn công ty.',
        'Hệ thống Quản lý Văn bản (DMS) tự động lưu trữ và đồng bộ hóa tài liệu này trực tiếp lên máy chủ dưới dạng file vật lý trong thư mục dự án.',
        'Các thành viên trong phòng ban có thể cùng xem, quản lý trực tuyến. Quy trình bảo mật tối đa, hạn chế việc rò rỉ dữ liệu qua các kênh phân phối không chính thức.'
      ],
      color: '2b579a'
    },
    {
      name: 'Hợp đồng lao động - Nguyễn Văn A.docx',
      title: 'HỢP ĐỒNG LAO ĐỘNG VÔ THỜI HẠN',
      content: [
        'CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM\nĐộc lập - Tự do - Hạnh phúc\n---o0o---',
        'Hôm nay, ngày 22 tháng 05 năm 2026, tại văn phòng công ty, chúng tôi gồm các bên ký tên dưới đây chính thức giao kết hợp đồng lao động này.',
        'Bên A (Người sử dụng lao động): Công ty Công nghệ Cao DMS Tech\nĐại diện bởi: Giám đốc Điều hành\n\nBên B (Người lao động): Ông Nguyễn Văn A\nChức danh chuyên môn: Kỹ sư Phần mềm',
        'Công việc thực hiện: Nghiên cứu, phát triển hệ thống và phối hợp triển khai giải pháp kỹ thuật theo sự phân công của Ban Giám đốc.'
      ],
      color: '0078d4'
    },
    {
      name: 'Quyết định bổ nhiệm cán bộ nhân sự.docx',
      title: 'QUYẾT ĐỊNH BỔ NHIỆM CÁN BỘ',
      content: [
        'CÔNG TY CÔNG NGHỆ CAO DMS TECH\n---\nSố: 105/QĐ-DMSTECH',
        'Căn cứ Điều lệ hoạt động của Công ty DMS Tech.\nCăn cứ nhu cầu nhân sự của dự án và năng lực chuyên môn của cán bộ.',
        'QUYẾT ĐỊNH:\nĐiều 1: Bổ nhiệm ông Trần Văn B giữ chức vụ Trưởng phòng Công nghệ thông tin kể từ ngày ký quyết định này.',
        'Điều 2: Ông Trần Văn B hưởng lương, phụ cấp chức vụ và các quyền lợi liên quan theo quy chế của Công ty.'
      ],
      color: 'b71c1c'
    }
  ];

  for (const docInfo of initialDocs) {
    try {
      // Generate DOCX binary buffer
      const docxBuffer = await generateDocxBuffer(docInfo.title, docInfo.content, docInfo.color);
      const sizeKb = (docxBuffer.length / 1024).toFixed(2);

      // Insert metadata to SQLite
      db.run(
        'INSERT INTO documents (name, size_kb) VALUES (?, ?)',
        [docInfo.name, sizeKb],
        function(err) {
          if (err) {
            console.error(`Error seeding metadata for ${docInfo.name}:`, err.message);
            return;
          }
          
          const docId = this.lastID;
          const docxPath = path.join(DOCUMENTS_DIR, `${docId}.docx`);
          
          try {
            fs.writeFileSync(docxPath, docxBuffer);
            console.log(`Successfully seeded physical document ID ${docId}: ${docInfo.name} (${sizeKb} KB)`);
          } catch (writeErr) {
            console.error(`Failed to write physical files for ID ${docId}:`, writeErr);
          }
        }
      );
    } catch (err) {
      console.error(`Failed to seed ${docInfo.name}:`, err);
    }
  }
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

// 1. Get list of all documents
app.get('/api/documents', (req, res) => {
  db.all('SELECT id, name, size_kb, updated_at FROM documents ORDER BY updated_at DESC', [], (err, rows) => {
    if (err) {
      return res.status(500).json({ error: err.message });
    }
    res.json(rows);
  });
});

// 2. Get a single document details (metadata only)
app.get('/api/documents/:id', (req, res) => {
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

// 3. Download DOCX file from physical storage
app.get('/api/documents/:id/download', (req, res) => {
  const { id } = req.params;
  db.get('SELECT name FROM documents WHERE id = ?', [id], (err, row) => {
    if (err) {
      return res.status(500).json({ error: err.message });
    }
    if (!row) {
      return res.status(404).json({ error: 'Document not found' });
    }

    const docxPath = path.join(DOCUMENTS_DIR, `${id}.docx`);
    if (!fs.existsSync(docxPath)) {
      return res.status(404).json({ error: 'DOCX binary file not found on disk' });
    }

    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(row.name)}"`);
    res.sendFile(docxPath);
  });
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
app.post('/api/documents/create', async (req, res) => {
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

    db.run(
      'INSERT INTO documents (name, size_kb) VALUES (?, ?)',
      [name, sizeKb],
      function(err) {
        if (err) {
          return res.status(500).json({ error: err.message });
        }
        
        const docId = this.lastID;
        const docxPath = path.join(DOCUMENTS_DIR, `${docId}.docx`);
        
        try {
          fs.writeFileSync(docxPath, docxBuffer);
          
          res.status(201).json({
            id: docId,
            name: name,
            size_kb: sizeKb,
            updated_at: new Date().toISOString()
          });
        } catch (writeErr) {
          console.error('Error writing physical files on create:', writeErr);
          res.status(500).json({ error: 'Failed to write physical files' });
        }
      }
    );
  } catch (err) {
    res.status(500).json({ error: 'Failed to create document' });
  }
});

// 4.1 Upload a docx document
app.post('/api/documents/upload', upload.single('file'), async (req, res) => {
  if (!req.file) {
    return res.status(400).json({ error: 'Không tìm thấy tệp tải lên' });
  }

  const name = req.file.originalname;
  if (!name.endsWith('.docx')) {
    return res.status(400).json({ error: 'Hệ thống chỉ chấp nhận tệp định dạng .docx' });
  }

  const docxBuffer = req.file.buffer;
  const sizeKb = (docxBuffer.length / 1024).toFixed(2);

  db.run(
    'INSERT INTO documents (name, size_kb) VALUES (?, ?)',
    [name, sizeKb],
    function(err) {
      if (err) {
        console.error('Error inserting uploaded document:', err.message);
        return res.status(500).json({ error: 'Lỗi lưu tệp vào cơ sở dữ liệu' });
      }
      
      const docId = this.lastID;
      const docxPath = path.join(DOCUMENTS_DIR, `${docId}.docx`);
      
      try {
        fs.writeFileSync(docxPath, docxBuffer);
        
        res.status(201).json({
          id: docId,
          name: name,
          size_kb: sizeKb,
          updated_at: new Date().toISOString()
        });
      } catch (writeErr) {
        console.error('Error writing physical files on upload:', writeErr);
        res.status(500).json({ error: 'Lỗi lưu file vật lý' });
      }
    }
  );
});

// 5. Delete document from system
app.delete('/api/documents/:id', (req, res) => {
  const { id } = req.params;
  db.run('DELETE FROM documents WHERE id = ?', [id], function(err) {
    if (err) {
      return res.status(500).json({ error: err.message });
    }
    if (this.changes === 0) {
      return res.status(404).json({ error: 'Document not found' });
    }

    const docxPath = path.join(DOCUMENTS_DIR, `${id}.docx`);

    try {
      if (fs.existsSync(docxPath)) fs.unlinkSync(docxPath);
    } catch (unlinkErr) {
      console.error('Error deleting physical files:', unlinkErr);
    }

    res.json({ success: true, message: 'Xóa tài liệu thành công!' });
  });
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
