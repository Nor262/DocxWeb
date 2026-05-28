// Dashboard Client-Side Logic
document.addEventListener('DOMContentLoaded', () => {
  // Elements
  const documentListBody = document.getElementById('document-list-body');
  const btnOpenCreateModal = document.getElementById('btn-open-create-modal');
  const btnCloseCreateModal = document.getElementById('btn-close-create-modal');
  const btnSubmitCreateDoc = document.getElementById('btn-submit-create-doc');
  const createModal = document.getElementById('create-modal');
  const docNameInput = document.getElementById('doc-name-input');
  const fileUploadInput = document.getElementById('file-upload-input');
  const btnTriggerUpload = document.getElementById('btn-trigger-upload');

  // Metric Elements
  const metricTotalDocs = document.getElementById('metric-total-docs');
  const metricStorageSize = document.getElementById('metric-storage-size');
  const metricLastUpdate = document.getElementById('metric-last-update');

  // Load documents on init
  loadDocuments();

  // File upload event listeners
  btnTriggerUpload.addEventListener('click', () => {
    fileUploadInput.click();
  });

  fileUploadInput.addEventListener('change', (e) => {
    const file = e.target.files[0];
    if (!file) return;

    if (!file.name.endsWith('.docx')) {
      showToast('Hệ thống chỉ chấp nhận tệp tin định dạng Word (.docx)!', 'danger');
      fileUploadInput.value = '';
      return;
    }

    const formData = new FormData();
    formData.append('file', file);

    btnTriggerUpload.disabled = true;
    btnTriggerUpload.innerText = 'Đang tải lên...';

    fetch('/api/documents/upload', {
      method: 'POST',
      body: formData
    })
      .then(res => {
        if (!res.ok) {
          return res.json().then(data => { throw new Error(data.error || 'Lỗi tải lên tệp tin') });
        }
        return res.json();
      })
      .then(newDoc => {
        showToast(`Tải lên thành công: ${newDoc.name}`, 'success');
        loadDocuments();
      })
      .catch(err => {
        showToast(err.message, 'danger');
      })
      .finally(() => {
        btnTriggerUpload.disabled = false;
        btnTriggerUpload.innerHTML = `
          <svg viewBox="0 0 24 24" width="18" height="18" stroke="currentColor" stroke-width="2.5" fill="none" stroke-linecap="round" stroke-linejoin="round">
            <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path>
            <polyline points="17 8 12 3 7 8"></polyline>
            <line x1="12" y1="3" x2="12" y2="15"></line>
          </svg>
          Tải lên tệp .docx
        `;
        fileUploadInput.value = '';
      });
  });

  // Modal event listeners
  btnOpenCreateModal.addEventListener('click', () => {
    createModal.classList.add('active');
    docNameInput.value = '';
    docNameInput.focus();
  });

  btnCloseCreateModal.addEventListener('click', () => {
    createModal.classList.remove('active');
  });

  // Create document
  btnSubmitCreateDoc.addEventListener('click', createNewDocument);
  docNameInput.addEventListener('keypress', (e) => {
    if (e.key === 'Enter') {
      createNewDocument();
    }
  });

  // Fetch all documents from server API
  function loadDocuments() {
    fetch('/api/documents')
      .then(res => {
        if (!res.ok) throw new Error('Không thể tải danh sách tài liệu');
        return res.json();
      })
      .then(data => {
        renderDocuments(data);
        updateMetrics(data);
      })
      .catch(err => {
        console.error(err);
        showToast('Lỗi: ' + err.message, 'danger');
        documentListBody.innerHTML = `
          <tr>
            <td colspan="5" style="text-align: center; color: var(--danger); padding: 40px 0;">
              Lỗi kết nối máy chủ hoặc cơ sở dữ liệu!
            </td>
          </tr>
        `;
      });
  }

  // Render documents in table
  function renderDocuments(documents) {
    if (documents.length === 0) {
      documentListBody.innerHTML = `
        <tr>
          <td colspan="5" style="text-align: center; color: var(--text-muted); padding: 40px 0;">
            Hệ thống trống. Hãy bấm "Tạo văn bản mới" để bắt đầu!
          </td>
        </tr>
      `;
      return;
    }

    documentListBody.innerHTML = '';
    documents.forEach(doc => {
      const formattedDate = new Date(doc.updated_at).toLocaleString('vi-VN');
      const tr = document.createElement('tr');
      tr.innerHTML = `
        <td>
          <div class="doc-name-cell">
            <div class="doc-icon">
              <svg viewBox="0 0 24 24" width="20" height="20" stroke="currentColor" stroke-width="2" fill="none">
                <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path>
                <polyline points="14 2 14 8 20 8"></polyline>
                <line x1="16" y1="13" x2="8" y2="13"></line>
                <line x1="16" y1="17" x2="8" y2="17"></line>
                <polyline points="10 9 9 9 8 9"></polyline>
              </svg>
            </div>
            <span>${escapeHTML(doc.name)}</span>
          </div>
        </td>
        <td><span class="badge badge-docx">DOCX</span></td>
        <td>${doc.size_kb} KB</td>
        <td class="doc-date">${formattedDate}</td>
        <td>
          <div class="table-actions">
            <button class="btn btn-primary" onclick="editDocRealWopi(${doc.id})" style="background-color: #185abd; color: white;" title="Nhúng trực tiếp Microsoft Word Online (Cần ngrok/domain công khai)">
              MS Word
            </button>
            <button class="btn btn-primary" onclick="editDocOnlyOffice(${doc.id})" style="background-color: #ff6f3c; border-color: #ff6f3c; color: white;" title="Sửa bằng ONLYOFFICE Docs API (Chạy nội bộ/LAN)">
              ONLYOFFICE
            </button>
            <button class="btn btn-primary" onclick="editDocGoogle(${doc.id})" style="background-color: #0f9d58; border-color: #0f9d58; color: white;" title="Sửa bằng Google Docs (Đồng bộ Drive trực tuyến)">
              Google Docs
            </button>
            <button class="btn btn-secondary" onclick="downloadDoc(${doc.id}, '${escapeHTML(doc.name)}')">
              <svg viewBox="0 0 24 24" width="14" height="14" stroke="currentColor" stroke-width="2.5" fill="none">
                <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path>
                <polyline points="7 10 12 15 17 10"></polyline>
                <line x1="12" y1="15" x2="12" y2="3"></line>
              </svg>
            </button>
            <button class="btn btn-secondary btn-danger" onclick="deleteDoc(${doc.id})">
              <svg viewBox="0 0 24 24" width="14" height="14" stroke="currentColor" stroke-width="2.5" fill="none">
                <polyline points="3 6 5 6 21 6"></polyline>
                <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
                <line x1="10" y1="11" x2="10" y2="17"></line>
                <line x1="14" y1="11" x2="14" y2="17"></line>
              </svg>
            </button>
          </div>
        </td>
      `;
      documentListBody.appendChild(tr);
    });
  }

  // Update statistic dashboard metrics cards
  function updateMetrics(documents) {
    metricTotalDocs.innerText = documents.length;

    // Sum storage size
    const totalSize = documents.reduce((sum, doc) => sum + parseFloat(doc.size_kb), 0);
    metricStorageSize.innerText = `${totalSize.toFixed(2)} KB`;

    // Last update
    if (documents.length > 0) {
      const dates = documents.map(doc => new Date(doc.updated_at));
      const maxDate = new Date(Math.max(...dates));

      const timeStr = maxDate.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
      metricLastUpdate.innerText = timeStr;
    } else {
      metricLastUpdate.innerText = '--:--';
    }
  }

  // Action: Create New Document
  function createNewDocument() {
    let name = docNameInput.value.trim();
    if (!name) {
      showToast('Vui lòng nhập tên tài liệu!', 'danger');
      return;
    }

    if (!name.endsWith('.docx')) {
      name += '.docx';
    }

    btnSubmitCreateDoc.disabled = true;
    btnSubmitCreateDoc.innerText = 'Đang khởi tạo...';

    fetch('/api/documents/create', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ name })
    })
      .then(res => {
        if (!res.ok) throw new Error('Không thể tạo văn bản mới');
        return res.json();
      })
      .then(newDoc => {
        showToast(`Tạo thành công: ${newDoc.name}`, 'success');
        createModal.classList.remove('active');
        loadDocuments();

        // Open directly in editor after 1s
        setTimeout(() => {
          editDocOnlyOffice(newDoc.id);
        }, 800);
      })
      .catch(err => {
        showToast(err.message, 'danger');
      })
      .finally(() => {
        btnSubmitCreateDoc.disabled = false;
        btnSubmitCreateDoc.innerText = 'Tạo tài liệu';
      });
  }

  // Helper to prevent HTML Injection
  function escapeHTML(str) {
    return str.replace(/[&<>'"]/g,
      tag => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        "'": '&#39;',
        '"': '&quot;'
      }[tag] || tag)
    );
  }
});

// Global Window Functions for Action Handlers
function editDocRealWopi(id) {
  window.location.href = `/wopi-embed.html?id=${id}`;
}

function editDocOnlyOffice(id) {
  window.location.href = `/onlyoffice-editor.html?id=${id}`;
}

function editDocGoogle(id) {
  fetch(`/api/documents/${id}/edit-url`)
    .then(res => {
      if (!res.ok) {
        return res.json().then(data => { throw new Error(data.error || 'Không thể lấy liên kết chỉnh sửa Google Docs') });
      }
      return res.json();
    })
    .then(data => {
      if (data.edit_url) {
        window.open(data.edit_url, '_blank');
      } else {
        showToast('Không tìm thấy liên kết chỉnh sửa!', 'danger');
      }
    })
    .catch(err => {
      showToast(err.message, 'danger');
    });
}

function downloadDoc(id, name) {
  window.location.href = `/api/documents/${id}/download`;
  showToast(`Đang tải xuống: ${name}...`, 'info');
}

function deleteDoc(id) {
  if (!confirm('Bạn có chắc chắn muốn xóa vĩnh viễn tài liệu này khỏi cơ sở dữ liệu trên máy chủ?')) {
    return;
  }

  fetch(`/api/documents/${id}`, {
    method: 'DELETE'
  })
    .then(res => {
      if (!res.ok) throw new Error('Lỗi khi xóa tài liệu');
      return res.json();
    })
    .then(result => {
      showToast('Đã xóa văn bản khỏi DB của máy chủ!', 'success');
      // Reload lists using custom DOM event or function reload
      window.location.reload();
    })
    .catch(err => {
      showToast(err.message, 'danger');
    });
}

// Global Toast System
function showToast(message, type = 'success') {
  const container = document.getElementById('toast-container');
  const toast = document.createElement('div');
  toast.className = `toast toast-${type}`;

  let icon = '';
  if (type === 'success') {
    icon = `<svg viewBox="0 0 24 24" width="18" height="18" stroke="currentColor" stroke-width="2.5" fill="none"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"></path><polyline points="22 4 12 14.01 9 11.01"></polyline></svg>`;
  } else if (type === 'danger') {
    icon = `<svg viewBox="0 0 24 24" width="18" height="18" stroke="currentColor" stroke-width="2.5" fill="none"><circle cx="12" cy="12" r="10"></circle><line x1="15" y1="9" x2="9" y2="15"></line><line x1="9" y1="9" x2="15" y2="15"></line></svg>`;
  } else {
    icon = `<svg viewBox="0 0 24 24" width="18" height="18" stroke="currentColor" stroke-width="2.5" fill="none"><circle cx="12" cy="12" r="10"></circle><line x1="12" y1="16" x2="12" y2="12"></line><line x1="12" y1="9" x2="12.01" y2="9"></line></svg>`;
  }

  toast.innerHTML = `
    <div class="toast-icon">${icon}</div>
    <div class="toast-message">${message}</div>
  `;

  container.appendChild(toast);

  // Trigger entry animation
  setTimeout(() => toast.classList.add('active'), 50);

  // Fade out and remove
  setTimeout(() => {
    toast.classList.remove('active');
    setTimeout(() => {
      toast.remove();
    }, 300);
  }, 4000);
}
