// Auth logic for Google Sign-In
document.addEventListener('DOMContentLoaded', () => {
  checkSession();
});

function checkSession() {
  fetch('/api/auth/session')
    .then(res => {
      if (res.ok) {
        return res.json();
      }
      throw new Error('Not logged in');
    })
    .then(user => {
      onUserLoggedIn(user);
    })
    .catch(() => {
      onUserLoggedOut();
    });
}

function onUserLoggedIn(user) {
  // Show dashboard
  document.querySelector('.app-container').style.display = 'flex';
  document.getElementById('login-screen').style.display = 'none';

  // Set user details in sidebar
  const userDisplayName = document.getElementById('user-display-name');
  const userEmail = document.getElementById('user-email');
  const userAvatar = document.getElementById('user-avatar');

  if (userDisplayName) userDisplayName.textContent = user.name || user.email.split('@')[0];
  if (userEmail) userEmail.textContent = user.email;
  if (userAvatar) {
    const initials = (user.name || user.email).substring(0, 2).toUpperCase();
    userAvatar.textContent = initials;
  }

  // Trigger custom event or global reload if needed
  window.dispatchEvent(new CustomEvent('dms-auth-success', { detail: user }));
}

function onUserLoggedOut() {
  // Hide dashboard
  document.querySelector('.app-container').style.display = 'none';
  document.getElementById('login-screen').style.display = 'flex';

  // Initialize GIS Sign-In Button
  fetch('/api/google/status')
    .then(res => res.json())
    .then(status => {
      if (status.client_id) {
        google.accounts.id.initialize({
          client_id: status.client_id,
          callback: handleCredentialResponse
        });
        google.accounts.id.renderButton(
          document.getElementById('google-signin-button'),
          { theme: 'outline', size: 'large', width: '300' }
        );
      } else {
        console.error('Google client_id not configured on server.');
        const signinBtn = document.getElementById('google-signin-button');
        if (signinBtn) {
          signinBtn.innerHTML = '<div style="color: red; padding: 10px;">Chưa cấu hình Google Client ID trên máy chủ!</div>';
        }
      }
    })
    .catch(err => {
      console.error('Failed to load API status:', err);
    });
}

function handleCredentialResponse(response) {
  // Submit ID token to backend
  fetch('/api/auth/google', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ id_token: response.credential })
  })
    .then(res => {
      if (res.ok) {
        return res.json();
      }
      return res.json().then(err => { throw new Error(err.error || 'Authentication failed') });
    })
    .then(data => {
      onUserLoggedIn(data.user);
      // Reload documents by reloading window (or calling loadDocuments)
      window.location.reload();
    })
    .catch(err => {
      alert('Đăng nhập thất bại: ' + err.message);
    });
}

// Hook logout button in sidebar
document.addEventListener('click', (e) => {
  if (e.target.closest('#btn-logout-dms')) {
    logoutDMS();
  }
});

function logoutDMS() {
  fetch('/api/auth/logout', { method: 'POST' })
    .then(() => {
      onUserLoggedOut();
    })
    .catch(err => {
      console.error('Logout error:', err);
    });
}
