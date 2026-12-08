export const API_BASE = (
  import.meta.env.VITE_API_URL || 'http://localhost:5000'
).replace(/\/+$/, '');

async function request(path, options = {}) {
  const isFormData = options.body instanceof FormData;
  const headers = {
    ...(isFormData ? {} : { 'Content-Type': 'application/json' }),
    ...(options.headers || {}),
  };

  const response = await fetch(`${API_BASE}${path}`, {
    ...options,
    credentials: 'include',
    headers,
  });

  const contentType = response.headers.get('content-type') || '';
  const data = contentType.includes('application/json')
    ? await response.json().catch(() => ({}))
    : {};

  if (!response.ok) {
    throw new Error(data.error || `Request failed (${response.status})`);
  }
  return data;
}

export const authApi = {
  me: () => request('/api/auth/me'),
  register: (email, password) =>
    request('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    }),
  login: (email, password) =>
    request('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    }),
  logout: () =>
    request('/api/auth/logout', {
      method: 'POST',
    }),
};

export const documentsApi = {
  list: () => request('/api/documents'),
  upload: (title, file) => {
    const formData = new FormData();
    formData.append('title', title);
    formData.append('file', file);
    return request('/api/documents', {
      method: 'POST',
      body: formData,
    });
  },
  share: (documentId, email, permission) =>
    request(`/api/documents/${documentId}/share`, {
      method: 'POST',
      body: JSON.stringify({ email, permission }),
    }),
  revokeShare: (documentId, targetUserId) =>
    request(`/api/documents/${documentId}/share/${targetUserId}`, {
      method: 'DELETE',
    }),
  remove: (documentId) =>
    request(`/api/documents/${documentId}`, {
      method: 'DELETE',
    }),
  getAudit: (documentId) => request(`/api/documents/${documentId}/audit`),
  getViewUrl: (documentId) => `${API_BASE}/api/documents/${documentId}/view`,
  getDownloadUrl: (documentId) => `${API_BASE}/api/documents/${documentId}/download`,
  fetchTextPreview: async (documentId) => {
    const response = await fetch(`${API_BASE}/api/documents/${documentId}/view`, {
      credentials: 'include',
    });
    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      throw new Error(data.error || `Failed to load document (${response.status})`);
    }
    return response.text();
  },
  downloadFile: async (doc) => {
    const response = await fetch(`${API_BASE}/api/documents/${doc.id}/download`, {
      credentials: 'include',
    });
    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      throw new Error(data.error || `Download failed (${response.status})`);
    }
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = doc.original_filename || doc.title || 'document';
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  },
};

export const auditApi = {
  list: () => request('/api/audit'),
  verify: () => request('/api/audit/verify'),
};
