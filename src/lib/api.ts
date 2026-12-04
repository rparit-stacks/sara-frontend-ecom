// API Configuration
import type { InquiryPageContent } from '@/components/inquiry/inquiryContent';
import { dispatchLoggedOut } from '@/lib/authEvents';
import { toast } from 'sonner';

export const API_BASE_URL = import.meta.env.VITE_API_URL as string;

// Helper function to get user email from JWT token
export const getUserEmailFromToken = (): string | null => {
  if (typeof window === 'undefined') return null;
  const token = localStorage.getItem('authToken');
  if (!token) return null;
  try {
    const payload = JSON.parse(atob(token.split('.')[1]));
    return payload.sub || payload.email || null;
  } catch {
    return null;
  }
};

// Builds a readable Error from a failed upload response. The body is read exactly ONCE as text and
// parsed afterwards: reading it with json() and then falling back to text() throws "Body is
// disturbed or locked" (Safari) / "body stream already read" (Chrome) whenever the server replies
// with non-JSON (nginx 413 page, 502/504 timeout), which hid the real error on mobile uploads.
async function uploadErrorFrom(response: Response, fallback: string): Promise<Error> {
  if (response.status === 413) {
    return new Error('This file is too large for the server. Please pick a smaller photo.');
  }
  if (response.status === 502 || response.status === 503 || response.status === 504) {
    return new Error('Server timed out while uploading. Please check your connection and try again.');
  }
  const text = await response.text().catch(() => '');
  try {
    const data = JSON.parse(text) as { source?: string; error?: string };
    if (data.source === 'cloudinary') return new Error(`Cloudinary error: ${data.error || fallback}`);
    if (data.source === 'validation') return new Error(`File validation error: ${data.error || fallback}`);
    return new Error(`Upload failed: ${data.error || 'Unknown error'}`);
  } catch {
    return new Error(text.trim().startsWith('<') || !text.trim() ? fallback : text);
  }
}

/**
 * Upload for guests and customers (inquiry form, custom designs, payment proof, client chat).
 * Goes to the narrow public endpoint, not /api/admin/*, which needs an admin login.
 */
async function uploadPublicFile(file: File, folder: string): Promise<string> {
  const MAX_FILE_SIZE = file.type.startsWith('image/') ? 10 * 1024 * 1024 : 25 * 1024 * 1024;
  if (file.size > MAX_FILE_SIZE) {
    throw new Error(`File is too large (${(file.size / (1024 * 1024)).toFixed(1)}MB). Maximum ${MAX_FILE_SIZE / (1024 * 1024)}MB.`);
  }
  const formData = new FormData();
  formData.append('file', file);
  formData.append('folder', folder);
  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}/api/public/uploads`, { method: 'POST', body: formData });
  } catch {
    throw new Error('Upload failed. Please check your connection and try again.');
  }
  if (!response.ok) throw await uploadErrorFrom(response, 'Upload failed');
  const data = (await response.json()) as { url?: string };
  if (!data.url) throw new Error('Upload failed');
  return data.url;
}

// Global loading state management
let loadingCallbacks: Set<(loading: boolean, message?: string) => void> = new Set();

export const registerLoadingCallback = (callback: (loading: boolean, message?: string) => void) => {
  loadingCallbacks.add(callback);
  return () => loadingCallbacks.delete(callback);
};

const setGlobalLoading = (loading: boolean, message?: string) => {
  loadingCallbacks.forEach(cb => cb(loading, message));
};

// ---- Silent token refresh -------------------------------------------------
// Access tokens live 24h, refresh tokens 30 days. On a 401 we spend the refresh token once to
// get a new access token and replay the original request, so a session survives a month without
// the user (or admin, who used to get dropped after an hour) ever seeing a login screen.
//
// In-flight promises are shared per side: a page that fires five requests at once gets five
// 401s, and without this each would burn its own refresh — the last four racing against an
// already-rotated token and logging the user out.
let userRefreshInFlight: Promise<string | null> | null = null;
let adminRefreshInFlight: Promise<string | null> | null = null;

async function refreshAccessToken(isAdminRoute: boolean): Promise<string | null> {
  const storageKey = isAdminRoute ? 'adminToken' : 'authToken';
  const refreshKey = isAdminRoute ? 'adminRefreshToken' : 'refreshToken';
  const endpoint = isAdminRoute ? '/api/admin/auth/refresh' : '/api/auth/refresh';

  const refreshToken = localStorage.getItem(refreshKey);
  if (!refreshToken) return null;

  try {
    const response = await fetch(`${API_BASE_URL}${endpoint}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken }),
    });
    if (!response.ok) {
      // Refresh token itself is expired/revoked — nothing left to try.
      localStorage.removeItem(refreshKey);
      return null;
    }
    const data = await response.json();
    if (!data?.token) return null;
    localStorage.setItem(storageKey, data.token);
    // The server rotates the refresh token on every use; store the new one or the next
    // refresh would present a stale token.
    if (data.refreshToken) localStorage.setItem(refreshKey, data.refreshToken);
    return data.token as string;
  } catch {
    return null;
  }
}

function refreshAccessTokenShared(isAdminRoute: boolean): Promise<string | null> {
  if (isAdminRoute) {
    adminRefreshInFlight = adminRefreshInFlight ?? refreshAccessToken(true).finally(() => {
      adminRefreshInFlight = null;
    });
    return adminRefreshInFlight;
  }
  userRefreshInFlight = userRefreshInFlight ?? refreshAccessToken(false).finally(() => {
    userRefreshInFlight = null;
  });
  return userRefreshInFlight;
}

/** Backend's GlobalExceptionHandler always names the human-readable field
 *  "error" (never "message") — shared by both the 401 branch and every
 *  other error status in fetchApi() below, so both paths agree on how a
 *  friendly message is extracted from a raw response body. */
function parseApiErrorBody(rawBody: string): { error?: string; errorCode?: string } | null {
  if (!rawBody) return null;
  try {
    return JSON.parse(rawBody);
  } catch {
    return null;
  }
}

// Helper function for API calls
// `skipAuth: true` sends the request anonymously (no Authorization header, no refresh/logout
// handling) without touching localStorage — used for guest checkout.
type FetchApiOptions = RequestInit & { skipAuth?: boolean };

async function fetchApi<T>(endpoint: string, fetchOptions?: FetchApiOptions, isRetryAfterRefresh = false): Promise<T> {
  const { skipAuth, ...options } = fetchOptions ?? {};
  // Check if it's an admin route – use adminToken ONLY for admin routes
  const isAdminRoute = endpoint.startsWith('/api/admin');
  const adminToken = localStorage.getItem('adminToken');
  const authToken = localStorage.getItem('authToken');
  // User endpoints use authToken; admin endpoints use adminToken.
  const token = skipAuth
    ? null
    : isAdminRoute
      ? (adminToken || authToken)
      : authToken;
  
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(options?.headers as Record<string, string>),
  };
  
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
    // Log token info for debugging (first 20 chars only)
    console.log(`[API] Token being sent: ${token.substring(0, 20)}... (length: ${token.length})`);
  } else {
    console.warn(`[API] No token available for endpoint: ${endpoint}`);
  }
  
  // Log API call
  const method = options?.method || 'GET';
  console.log(`[API Call] ${method} ${endpoint}`, {
    hasToken: !!token,
    isAdminRoute,
    body: options?.body ? JSON.parse(options.body as string) : null,
  });
  
  const startTime = Date.now();
  const minDuration = 300; // Minimum 300ms loading visibility
  
  // Show loading for non-GET requests — but not for chat/workspace actions (they use optimistic UI).
  const isChatAction =
    endpoint.includes('/api/portal/projects/') ||
    endpoint.includes('/api/admin/manufacturing/projects/');
  const shouldShowLoading = (method !== 'GET' || endpoint.includes('/cart') || endpoint.includes('/checkout'))
    && !isChatAction;
  
  if (shouldShowLoading) {
    setGlobalLoading(true, 'Loading...');
  }
  
  // Fail hung GETs instead of showing the spinner forever. Only GET is aborted:
  // it is idempotent and safe to retry. Mutations/uploads (POST/PUT/PATCH/DELETE)
  // are NEVER aborted — killing them mid-flight risks half-applied writes and
  // spams Tomcat with RecycleRequiredException. Caller-supplied signals win.
  const timeoutMs = 30000;
  const controller = new AbortController();
  const canTimeout = method === 'GET' && !options?.signal;
  const timeoutId = canTimeout ? setTimeout(() => controller.abort(), timeoutMs) : undefined;

  try {
    const response = await fetch(`${API_BASE_URL}${endpoint}`, {
      ...options,
      headers,
      signal: options?.signal ?? (canTimeout ? controller.signal : undefined),
    });
    if (timeoutId) clearTimeout(timeoutId);

    const duration = Date.now() - startTime;
    
    if (!response.ok) {
      const error = await response.text();
      console.error(`[API Error] ${method} ${endpoint}`, {
        status: response.status,
        error,
        duration: `${duration}ms`,
        hasToken: !!token,
        tokenPreview: token ? `${token.substring(0, 20)}...` : 'none',
      });
      
      // Ensure minimum duration before hiding loading
      if (shouldShowLoading) {
        const remaining = Math.max(0, minDuration - duration);
        if (remaining > 0) {
          await new Promise(resolve => setTimeout(resolve, remaining));
        }
        setGlobalLoading(false);
      }
      
      // For 401 errors: try one silent refresh + replay before treating the session as dead.
      // Guarded by isRetryAfterRefresh so a still-401 replay can't loop.
      if (response.status === 401 && !isRetryAfterRefresh && token) {
        const newToken = await refreshAccessTokenShared(isAdminRoute);
        if (newToken) {
          if (shouldShowLoading) setGlobalLoading(false);
          return fetchApi<T>(endpoint, fetchOptions, true);
        }
      }

      if (response.status === 401) {
        const usedUserToken = !isAdminRoute && !!authToken && token === authToken;
        if (usedUserToken) {
          localStorage.removeItem('refreshToken');
          localStorage.removeItem('authToken');
          localStorage.removeItem('authEmail');
          window.dispatchEvent(new CustomEvent('auth:sessionInvalid', { detail: { reason: 'user_not_found_or_unauth' } }));
          dispatchLoggedOut();
        }
        const parsed401 = parseApiErrorBody(error);
        const errorObj = { status: 401, message: parsed401?.error || error || 'Unauthorized', errorCode: parsed401?.errorCode, response };
        throw errorObj;
      }

      // Backend's GlobalExceptionHandler always names the human-readable
      // field "error" — every non-401 status used to throw the raw,
      // unparsed response body as this Error's .message, which any
      // `toast.error((e as Error).message)` call site then showed verbatim.
      const parsedOther = parseApiErrorBody(error);
      const friendlyMessage = parsedOther?.error || error || `API Error: ${response.status}`;

      // ReadOnlyAdminFilter (sara-backend-ecom) 403s every mutation for a read-only admin with
      // this exact message — surfaced once here so every single admin action site (100+ forms/
      // buttons across the app) doesn't need its own read-only check or error handling.
      if (response.status === 403 && isAdminRoute && friendlyMessage.toLowerCase().includes('read-only')) {
        toast.error('Your admin account is read-only — this action is not allowed.');
      }

      const friendly = new Error(friendlyMessage);
      (friendly as Error & { status?: number; errorCode?: string; raw?: string }).status = response.status;
      (friendly as Error & { status?: number; errorCode?: string; raw?: string }).errorCode = parsedOther?.errorCode;
      (friendly as Error & { status?: number; errorCode?: string; raw?: string }).raw = error;
      throw friendly;
    }
    
    // Handle empty responses
    const text = await response.text();
    const data = text ? JSON.parse(text) : null;

    console.log(`[API Success] ${method} ${endpoint}`, {
      status: response.status,
      duration: `${duration}ms`,
      dataSize: JSON.stringify(data).length,
    });
    
    // Ensure minimum duration before hiding loading
    if (shouldShowLoading) {
      const remaining = Math.max(0, minDuration - duration);
      if (remaining > 0) {
        await new Promise(resolve => setTimeout(resolve, remaining));
      }
      setGlobalLoading(false);
    }
    
    return data;
  } catch (error) {
    if (timeoutId) clearTimeout(timeoutId);
    const duration = Date.now() - startTime;
    const isAbort = error instanceof DOMException && error.name === 'AbortError';
    console.error(`[API Exception] ${method} ${endpoint}`, {
      error: isAbort ? `timed out after ${timeoutMs}ms` : error instanceof Error ? error.message : error,
      duration: `${duration}ms`,
    });

    // Ensure minimum duration before hiding loading
    if (shouldShowLoading) {
      const remaining = Math.max(0, minDuration - duration);
      if (remaining > 0) {
        await new Promise(resolve => setTimeout(resolve, remaining));
      }
      setGlobalLoading(false);
    }

    if (isAbort) throw new Error('Request timed out. Please check your connection and try again.');
    throw error;
  }
}

// ===============================
// Products API
// ===============================
export const productsApi = {
  getAll: (params?: { status?: string; type?: string; categoryId?: number; userEmail?: string }) => {
    const searchParams = new URLSearchParams();
    if (params?.status) searchParams.set('status', params.status);
    if (params?.type) searchParams.set('type', params.type);
    if (params?.categoryId) searchParams.set('categoryId', params.categoryId.toString());
    if (params?.userEmail) searchParams.set('userEmail', params.userEmail);
    return fetchApi<any[]>(`/api/products?${searchParams}`);
  },
  /** Admin: get all products including those in personalized categories */
  /** Server-side paginated admin list (0-based page). */
  getAdminPage: (params: { page: number; size: number; q?: string; type?: string; status?: string; categoryId?: number }) => {
    const sp = new URLSearchParams({ page: String(params.page), size: String(params.size) });
    if (params.q) sp.set('q', params.q);
    if (params.type) sp.set('type', params.type);
    if (params.status) sp.set('status', params.status);
    if (params.categoryId) sp.set('categoryId', String(params.categoryId));
    return fetchApi<PagedResponse<any>>(`/api/admin/products/page?${sp}`);
  },
  getAllAdmin: (params?: { status?: string; type?: string; categoryId?: number }) => {
    const searchParams = new URLSearchParams();
    if (params?.status) searchParams.set('status', params.status);
    if (params?.type) searchParams.set('type', params.type);
    if (params?.categoryId) searchParams.set('categoryId', params.categoryId.toString());
    const query = searchParams.toString();
    return fetchApi<any[]>(`/api/admin/products${query ? `?${query}` : ''}`);
  },
  /** Admin: lightweight cached list for project chat product picker */
  getPicker: () => fetchApi<Array<{ id: number; name: string; slug?: string; price?: number; imageUrl?: string }>>('/api/products/picker'),
  /** Admin: get full product details (including custom fields, detail sections, variants) */
  getByIdAdmin: (id: number) => {
    return fetchApi<any>(`/api/admin/products/${id}`);
  },
  getById: (id: number, userEmail?: string) => {
    const params = new URLSearchParams();
    if (userEmail) params.set('userEmail', userEmail);
    const queryString = params.toString();
    return fetchApi<any>(`/api/products/${id}${queryString ? `?${queryString}` : ''}`);
  },
  getBySlug: (slug: string, userEmail?: string) => {
    const url = userEmail 
      ? `/api/products/slug/${slug}?userEmail=${encodeURIComponent(userEmail)}`
      : `/api/products/slug/${slug}`;
    return fetchApi<any>(url);
  },
  create: (data: any) => fetchApi<any>('/api/admin/products', { method: 'POST', body: JSON.stringify(data) }),
  createPlain: (data: any) => fetchApi<any>('/api/admin/products/plain', { method: 'POST', body: JSON.stringify(data) }),
  createDesigned: (data: any) => fetchApi<any>('/api/admin/products/designed', { method: 'POST', body: JSON.stringify(data) }),
  createDigital: (data: any) => fetchApi<any>('/api/admin/products/digital', { method: 'POST', body: JSON.stringify(data) }),
  update: (id: number, data: any) => fetchApi<any>(`/api/admin/products/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  delete: (id: number) => fetchApi<void>(`/api/admin/products/${id}`, { method: 'DELETE' }),
  bulkDelete: (ids: number[]) => fetchApi<any>('/api/admin/products/bulk', { method: 'DELETE', body: JSON.stringify({ ids }) }),
  toggleStatus: (id: number) => fetchApi<any>(`/api/admin/products/${id}/toggle-status`, { method: 'POST' }),
  bulkToggleStatus: (ids: number[], action: 'pause' | 'unpause') => 
    fetchApi<any>('/api/admin/products/bulk/toggle-status', { method: 'POST', body: JSON.stringify({ ids, action }) }),
  bulkCopy: (ids: number[]) =>
    fetchApi<{ message: string; copied: number; failed: number; errors: string[] }>('/api/admin/products/bulk/copy', { method: 'POST', body: JSON.stringify({ ids }) }),
  bulkUpdateCategory: (ids: number[], categoryId: number) =>
    fetchApi<{ message: string; count: number }>('/api/admin/products/bulk/update-category', { method: 'POST', body: JSON.stringify({ ids, categoryId }) }),
  exportToExcel: async () => {
    const response = await fetch(`${API_BASE_URL}/api/admin/products/export`, {
      method: 'GET',
      headers: {
        'Authorization': `Bearer ${localStorage.getItem('adminToken') || ''}`,
      },
    });
    if (!response.ok) {
      const reason = await response.text().catch(() => response.statusText) || 'Unknown error';
      throw new Error(`Failed to export: ${reason}`);
    }
    const blob = await response.blob();
    if (blob.size === 0) {
      throw new Error('Export returned an empty file');
    }
    const url = window.URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const contentDisposition = response.headers.get('content-disposition');
    const filename = contentDisposition?.split('filename=')[1]?.replace(/"/g, '') || 'products_export.xlsx';
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    window.URL.revokeObjectURL(url);
    document.body.removeChild(a);
  },
  createDigitalFromDesign: (designProductIdOrSlug: number | string, price?: number) => 
    fetchApi<any>(`/api/products/${encodeURIComponent(String(designProductIdOrSlug))}/create-digital`, { 
      method: 'POST', 
      body: JSON.stringify(price ? { price } : {}) 
    }),
  getDigitalFromDesign: (designProductIdOrSlug: number | string) => 
    fetchApi<any>(`/api/products/${encodeURIComponent(String(designProductIdOrSlug))}/digital`),
  downloadDigitalFiles: async (productId: number): Promise<Blob> => {
    const token = localStorage.getItem('authToken') || localStorage.getItem('adminToken');
    const response = await fetch(`${API_BASE_URL}/api/products/${productId}/download-digital`, {
      method: 'GET',
      headers: token ? { 'Authorization': `Bearer ${token}` } : {},
    });
    if (!response.ok) {
      throw new Error('Failed to download files');
    }
    return response.blob();
  },
  createFromUpload: (data: any) => fetchApi<any>('/api/products/create-from-upload', { method: 'POST', body: JSON.stringify(data) }),
  uploadMedia: async (files: File[], folder: string = 'products'): Promise<any[]> => {
    const CLOUDINARY_10MB_MSG = 'Upload failed: Cloudinary supports max 10MB. Please adjust file size or upgrade Cloudinary limits.';
    const MAX_FILE_SIZE = 10 * 1024 * 1024; // 10MB
    for (const file of files) {
      if (file.size > MAX_FILE_SIZE) {
        throw new Error(CLOUDINARY_10MB_MSG);
      }
    }
    
    const formData = new FormData();
    files.forEach(file => {
      formData.append('files', file);
    });
    formData.append('folder', folder);
    
    const token = localStorage.getItem('adminToken');
    console.log('[Product Media Upload] Uploading', files.length, 'files to:', `${API_BASE_URL}/api/admin/products/upload-media`);
    
    let response: Response;
    try {
      response = await fetch(`${API_BASE_URL}/api/admin/products/upload-media`, {
        method: 'POST',
        headers: token ? { 'Authorization': `Bearer ${token}` } : {},
        body: formData,
      });
    } catch (e) {
      throw new Error('Upload failed. Please check your connection and try again.');
    }
    
    if (!response.ok) {
      const errorText = await response.text();
      console.error('[Product Media Upload] Error:', errorText);
      try {
        const errorData = JSON.parse(errorText);
        if (errorData.source === 'cloudinary' || errorData.source === 'validation') {
          throw new Error(CLOUDINARY_10MB_MSG);
        }
        throw new Error(errorData.userMessage || errorData.error || 'Upload failed');
      } catch (err: any) {
        if (err instanceof Error && err.message === CLOUDINARY_10MB_MSG) throw err;
        if (err instanceof SyntaxError) throw new Error(errorText || 'Upload failed');
        throw err;
      }
    }
    
    const data = await response.json();
    if (data.errors && data.errors.length > 0) {
      const first = data.errors[0];
      const msg = typeof first === 'object' && first?.userMessage
        ? first.userMessage
        : (typeof first === 'object' && first?.source && (first.source === 'cloudinary' || first.source === 'validation'))
          ? CLOUDINARY_10MB_MSG
          : Array.isArray(data.errors)
            ? data.errors.map((e: any) => typeof e === 'object' ? (e.userMessage || e.error) : e).filter(Boolean).join(', ')
            : String(data.errors);
      throw new Error(msg || CLOUDINARY_10MB_MSG);
    }
    console.log('[Product Media Upload] Success:', data);
    return data.files || [];
  },
  
  // Upload digital file to S3. Returns { success: true, downloadUrl: "https://..." }
  uploadDigitalFile: async (file: File, productName?: string): Promise<{ success: boolean; downloadUrl: string }> => {
    const MAX_FILE_SIZE = 50 * 1024 * 1024; // 50MB
    if (file.size > MAX_FILE_SIZE) {
      throw new Error('Upload failed: File size exceeds 50MB limit.');
    }

    const formData = new FormData();
    formData.append('file', file);
    if (productName && productName.trim() !== '') {
      formData.append('productName', productName.trim());
    }

    const token = localStorage.getItem('adminToken');

    const response = await fetch(`${API_BASE_URL}/api/admin/products/upload-digital-file`, {
      method: 'POST',
      headers: token ? { 'Authorization': `Bearer ${token}` } : {},
      body: formData,
    });

    if (!response.ok) {
      const errorText = await response.text();
      try {
        const errorData = JSON.parse(errorText);
        throw new Error(errorData.error || 'Upload failed');
      } catch (err: any) {
        if (err instanceof SyntaxError) throw new Error(errorText || 'Upload failed');
        throw err;
      }
    }

    return await response.json();
  },
};

// ===============================
// Custom Products API (Make Your Own)
// ===============================
export const customProductsApi = {
  create: (data: any) => fetchApi<any>('/api/custom-products', { method: 'POST', body: JSON.stringify(data) }),
  getById: (id: number, userEmail?: string) => {
    const url = userEmail 
      ? `/api/custom-products/${id}?userEmail=${encodeURIComponent(userEmail)}`
      : `/api/custom-products/${id}`;
    return fetchApi<any>(url);
  },
  getSaved: () => fetchApi<any[]>('/api/custom-products/saved'),
  getAll: () => fetchApi<any[]>('/api/custom-products'),
  save: (id: number) => fetchApi<any>(`/api/custom-products/${id}/save`, { method: 'POST' }),
  delete: (id: number) => fetchApi<void>(`/api/custom-products/${id}`, { method: 'DELETE' }),
  deleteUnsaved: (id: number, userEmail?: string) => {
    const url = userEmail 
      ? `/api/custom-products/unsaved/${id}?userEmail=${encodeURIComponent(userEmail)}`
      : `/api/custom-products/unsaved/${id}`;
    return fetchApi<void>(url, { method: 'DELETE' });
  },
  uploadMedia: async (files: File[], folder: string = 'products'): Promise<any[]> => {
    // Customers use this (custom product designs), so it must not hit the admin-only endpoint.
    const uploaded: Array<{ url: string; type: string; filename: string }> = [];
    for (const file of files) {
      const url = await uploadPublicFile(file, folder);
      uploaded.push({ url, type: file.type.startsWith('video/') ? 'video' : 'image', filename: file.name });
    }
    return uploaded;
  },
};

// ===============================
// Plain Products (Fabrics) API
// ===============================
export const plainProductsApi = {
  getAll: (params?: { status?: string; categoryId?: number }) => {
    const searchParams = new URLSearchParams();
    if (params?.status) searchParams.set('status', params.status);
    if (params?.categoryId) searchParams.set('categoryId', params.categoryId.toString());
    return fetchApi<any[]>(`/api/plain-products?${searchParams}`);
  },
  getActive: () => fetchApi<any[]>('/api/plain-products/active'),
  getById: (id: number) => fetchApi<any>(`/api/plain-products/${id}`),
  create: (data: any) => fetchApi<any>('/api/admin/plain-products', { method: 'POST', body: JSON.stringify(data) }),
  update: (id: number, data: any) => fetchApi<any>(`/api/admin/plain-products/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  delete: (id: number) => fetchApi<void>(`/api/admin/plain-products/${id}`, { method: 'DELETE' }),
};

// ===============================
// Designs API
// ===============================
export const designsApi = {
  getAll: (params?: { status?: string; category?: string }) => {
    const searchParams = new URLSearchParams();
    if (params?.status) searchParams.set('status', params.status);
    if (params?.category) searchParams.set('category', params.category);
    return fetchApi<any[]>(`/api/designs?${searchParams}`);
  },
  getById: (id: number) => fetchApi<any>(`/api/designs/${id}`),
  getCategories: () => fetchApi<string[]>('/api/designs/categories'),
  create: (data: any) => fetchApi<any>('/api/admin/designs', { method: 'POST', body: JSON.stringify(data) }),
  update: (id: number, data: any) => fetchApi<any>(`/api/admin/designs/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  delete: (id: number) => fetchApi<void>(`/api/admin/designs/${id}`, { method: 'DELETE' }),
};

// ===============================
// Categories API
// ===============================
export const categoriesApi = {
  getAll: (activeOnly?: boolean, userEmail?: string) => {
    const params = new URLSearchParams();
    if (activeOnly) params.set('active', 'true');
    if (userEmail) params.set('userEmail', userEmail);
    const queryString = params.toString();
    return fetchApi<any[]>(`/api/categories${queryString ? `?${queryString}` : ''}`);
  },
  /** Admin panel: get all categories including personalised ones. Uses admin token. */
  getAllAdmin: () => fetchApi<any[]>('/api/admin/categories'),
  getById: (id: number) => fetchApi<any>(`/api/categories/id/${id}`),
  getBySlugPath: (slugPath: string) => fetchApi<any>(`/api/categories/${slugPath}`),
  getLeafCategories: () => fetchApi<any[]>('/api/categories/leaf'),
  getMyCategories: () => fetchApi<any[]>('/api/categories/my-categories'),
  getDashboardNotification: () => fetchApi<any>('/api/categories/dashboard-notification'),
  create: (data: any) => fetchApi<any>('/api/admin/categories', { method: 'POST', body: JSON.stringify(data) }),
  update: (id: number, data: any) => fetchApi<any>(`/api/admin/categories/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  delete: (id: number) => fetchApi<void>(`/api/admin/categories/${id}`, { method: 'DELETE' }),
  uploadImage: async (file: File): Promise<string> => {
    // Client-side file size validation (10MB)
    const MAX_FILE_SIZE = 10 * 1024 * 1024; // 10MB
    if (file.size > MAX_FILE_SIZE) {
      throw new Error(`File size exceeds 10MB limit. File size: ${(file.size / (1024 * 1024)).toFixed(2)}MB. Maximum allowed: 10MB`);
    }
    
    const formData = new FormData();
    formData.append('file', file);
    const token = localStorage.getItem('adminToken');
    console.log('[Category Image Upload] Uploading to:', `${API_BASE_URL}/api/admin/categories/upload-image`);
    let response: Response;
    try {
      response = await fetch(`${API_BASE_URL}/api/admin/categories/upload-image`, {
        method: 'POST',
        headers: token ? { 'Authorization': `Bearer ${token}` } : {},
        body: formData,
      });
    } catch {
      throw new Error('Upload failed. Please check your connection and try again.');
    }
    if (!response.ok) {
      throw await uploadErrorFrom(response, 'Failed to upload image');
    }
    const data = await response.json();
    console.log('[Category Image Upload] Success:', data.url);
    return data.url;
  },
};

// ===============================
// CMS API
// ===============================
export const cmsApi = {
  getHomepage: () => fetchApi<any>('/api/cms/homepage'),
  getBestSellers: () => fetchApi<number[]>('/api/cms/best-sellers'),
  getNewArrivals: () => fetchApi<number[]>('/api/cms/new-arrivals'),
  getTestimonials: () => fetchApi<any[]>('/api/cms/testimonials'),
  getOffers: () => fetchApi<any[]>('/api/cms/offers'),
  getInstagram: () => fetchApi<Array<{ imageUrl: string; linkUrl?: string }>>('/api/cms/instagram'),
  getBanners: () => fetchApi<any[]>('/api/cms/banners'),
  getContactInfo: () => fetchApi<Record<string, string>>('/api/cms/contact'),
  getHomepageBlogs: () => fetchApi<any[]>('/api/cms/homepage-blogs'),
  getAnnouncement: () => fetchApi<{ text: string }>('/api/cms/announcement'),
  
  // Admin
  setBestSellers: (productIds: number[]) => fetchApi<void>('/api/admin/cms/best-sellers', { method: 'PUT', body: JSON.stringify({ productIds }) }),
  setNewArrivals: (productIds: number[]) => fetchApi<void>('/api/admin/cms/new-arrivals', { method: 'PUT', body: JSON.stringify({ productIds }) }),
  
  getAllTestimonials: () => fetchApi<any[]>('/api/admin/cms/testimonials'),
  createTestimonial: (data: any) => fetchApi<any>('/api/admin/cms/testimonials', { method: 'POST', body: JSON.stringify(data) }),
  updateTestimonial: (id: number, data: any) => fetchApi<any>(`/api/admin/cms/testimonials/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteTestimonial: (id: number) => fetchApi<void>(`/api/admin/cms/testimonials/${id}`, { method: 'DELETE' }),
  
  generateTestimonialLink: () => fetchApi<any>('/api/admin/cms/testimonial-links', { method: 'POST' }),
  getTestimonialLinks: () => fetchApi<any[]>('/api/admin/cms/testimonial-links'),
  
  getAllOffers: () => fetchApi<any[]>('/api/admin/cms/offers'),
  createOffer: (data: any) => fetchApi<any>('/api/admin/cms/offers', { method: 'POST', body: JSON.stringify(data) }),
  updateOffer: (id: number, data: any) => fetchApi<any>(`/api/admin/cms/offers/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteOffer: (id: number) => fetchApi<void>(`/api/admin/cms/offers/${id}`, { method: 'DELETE' }),
  
  setInstagramPosts: (posts: Array<{ imageUrl: string; linkUrl?: string }>) => fetchApi<void>('/api/admin/cms/instagram', { method: 'PUT', body: JSON.stringify({ posts }) }),
  
  getAllBanners: () => fetchApi<any[]>('/api/admin/cms/banners'),
  createBanner: (data: any) => fetchApi<any>('/api/admin/cms/banners', { method: 'POST', body: JSON.stringify(data) }),
  updateBanner: (id: number, data: any) => fetchApi<any>(`/api/admin/cms/banners/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteBanner: (id: number) => fetchApi<void>(`/api/admin/cms/banners/${id}`, { method: 'DELETE' }),
  
  setContactInfo: (content: Record<string, string>) => fetchApi<void>('/api/admin/cms/contact', { method: 'PUT', body: JSON.stringify({ content }) }),
  
  setAnnouncement: (text: string) => fetchApi<void>('/api/admin/cms/announcement', { method: 'PUT', body: JSON.stringify({ text }) }),
};

// ===============================
// Blog API
// ===============================
export const blogApi = {
  getAll: (category?: string) => fetchApi<any[]>(`/api/blogs${category ? `?category=${category}` : ''}`),
  getById: (id: number) => fetchApi<any>(`/api/blogs/${id}`),
  getCategories: () => fetchApi<string[]>('/api/blogs/categories'),
  
  // Admin
  getAllAdmin: (params?: { status?: string; category?: string }) => {
    const searchParams = new URLSearchParams();
    if (params?.status) searchParams.set('status', params.status);
    if (params?.category) searchParams.set('category', params.category);
    return fetchApi<any[]>(`/api/admin/blogs?${searchParams}`);
  },
  getByIdAdmin: (id: number) => fetchApi<any>(`/api/admin/blogs/${id}`),
  create: (data: any) => fetchApi<any>('/api/admin/blogs', { method: 'POST', body: JSON.stringify(data) }),
  update: (id: number, data: any) => fetchApi<any>(`/api/admin/blogs/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  delete: (id: number) => fetchApi<void>(`/api/admin/blogs/${id}`, { method: 'DELETE' }),
  
  // Homepage blogs
  getHomepageBlogs: () => fetchApi<any[]>('/api/cms/homepage-blogs'),
  setHomepageBlogs: (blogIds: number[]) => fetchApi<void>('/api/admin/blogs/homepage', { method: 'PUT', body: JSON.stringify(blogIds) }),
};

// ===============================
// Contact API
// ===============================
export const contactApi = {
  submit: (data: any) => fetchApi<{ message: string }>('/api/contact/submit', { method: 'POST', body: JSON.stringify(data) }),
  
  // Admin
  getAllSubmissions: (status?: string) => {
    const url = status ? `/api/admin/contact/submissions?status=${status}` : '/api/admin/contact/submissions';
    return fetchApi<any[]>(url);
  },
  getSubmissionById: (id: number) => fetchApi<any>(`/api/admin/contact/submissions/${id}`),
  updateStatus: (id: number, status: string, adminNotes?: string) => 
    fetchApi<any>(`/api/admin/contact/submissions/${id}/status`, { 
      method: 'PUT', 
      body: JSON.stringify({ status, adminNotes }) 
    }),
  delete: (id: number) => fetchApi<void>(`/api/admin/contact/submissions/${id}`, { method: 'DELETE' }),
};

// ===============================
// Manufacturing Portal — Inquiry Form API
// ===============================
export interface ManufacturingFormDto {
  id: number;
  name: string;
  category: string;
  purpose: string;
  status: 'DRAFT' | 'PUBLISHED' | 'ARCHIVED';
  version: number;
  schema: Record<string, unknown> | null;
  createdAt?: string;
  updatedAt?: string;
}

export interface ManufacturingInquiryDto {
  id: number;
  reference: string;
  formId?: number;
  formVersion?: number;
  values: Record<string, unknown>;
  clientName?: string;
  clientEmail?: string;
  clientPhone?: string;
  brand?: string;
  source?: string;         // INQUIRY_FORM | CUSTOM_DESIGN
  adminNote?: string;
  status: 'NEW' | 'REVIEWING' | 'QUOTED' | 'DECLINED';
  currentStage?: string;   // INQUIRY | QUOTATION | INVOICING | DESIGNING | SAMPLING | PRODUCTION | DELIVERED
  currentStatus?: string;  // stage-specific status
  accountEmail?: string;   // signed-in user (id=email) at submit time
  accountName?: string;
  accountPhone?: string;
  createdAt: string;
}

export interface ManufacturingFormSaveRequest {
  name?: string;
  category?: string;
  purpose?: string;
  status?: string;
  schema?: Record<string, unknown>;
}

export interface CompanyProfile {
  name: string;
  tagline?: string;
  logoUrl?: string;
  addressLines: string[];
  phone?: string;
  email?: string;
  website?: string;
  gstin?: string;
}

export interface PortalAdminSettings {
  projectCodePrefix: string;
  defaultCurrency: string;
  autoGenerateProjectCodes: boolean;
}

export interface ManufacturingQuoteDto {
  id: number;
  reference: string;
  inquiryId?: number;
  title: string;
  clientName?: string;
  clientEmail?: string;
  clientPhone?: string;
  currency: string;
  total: number;
  status: 'DRAFT' | 'SENT' | 'ACCEPTED' | 'DECLINED';
  isTemplate?: boolean;
  /** True for exactly one quote per inquiry — the Live quotation; others are history. */
  active?: boolean;
  pdfUrl?: string;
  doc: Record<string, unknown> | null;
  createdAt?: string;
  updatedAt?: string;
  /** Only present on the response of sendQuote() — see DeliveryChannelStatusDto (backend). */
  whatsapp?: DeliveryChannelStatusDto;
}

/** Result of a single "send quote"/"send invoice" WhatsApp attempt — see the backend's
 *  DeliveryChannelStatusDto for the full attempted/sent/error contract. */
export interface DeliveryChannelStatusDto {
  attempted: boolean;
  sent: boolean;
  error?: string;
}

/** Real-time financial overview for a project: live quotation (reference only) + invoices. */
/** REQ-1 (Portal Feature Requirements, 1st Sept) — a "File Links" entry under a project's
 *  Resources: a label + URL to a file on a shared drive, not a portal-uploaded file.
 *  `addedByAdminEmail` is omitted from the client-facing listing. */
export interface ProjectResourceLinkDto {
  id: number;
  label: string;
  url: string;
  addedByAdminEmail: string | null;
  createdAt: string;
}

export interface FinancialOverviewDto {
  projectCode: string;
  status: string | null;
  liveQuotation: {
    id: number;
    reference: string;
    title: string;
    total: number;
    currency: string;
    status: string;
    createdAt?: string;
  } | null;
  quotationHistory: {
    id: number;
    reference: string;
    title: string;
    total: number;
    currency: string;
    status: string;
    createdAt?: string;
  }[];
  invoices: {
    id: number;
    reference: string;
    title: string;
    amount: number;
    currency: string;
    status: string;
    quoteReference?: string;
    paymentLinkCode?: string;
    createdAt?: string;
  }[];
  totalCollected: number;
  currency: string;
  paymentHistory: {
    id: number;
    linkCode?: string;
    amount: number;
    currency: string;
    status: string;
    payerName?: string;
    payerEmail?: string;
    paidAt?: string;
    createdAt?: string;
  }[];
}

export interface ManufacturingQuoteSaveRequest {
  inquiryId?: number;
  title?: string;
  clientName?: string;
  clientEmail?: string;
  clientPhone?: string;
  currency?: string;
  total?: number;
  status?: string;
  isTemplate?: boolean;
  pdfUrl?: string;
  doc?: Record<string, unknown>;
}

export const manufacturingApi = {
  // Public
  getPublishedInquiryForm: () =>
    fetchApi<ManufacturingFormDto | null>('/api/manufacturing/inquiry-form'),
  submitInquiry: (data: { formId?: number; values: Record<string, unknown> }) =>
    fetchApi<ManufacturingInquiryDto>('/api/manufacturing/inquiry', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  getInquiryContent: () =>
    fetchApi<InquiryPageContent | null>('/api/manufacturing/inquiry-content'),

  // Admin — inquiry page CMS content
  getInquiryContentAdmin: () =>
    fetchApi<InquiryPageContent | null>('/api/admin/manufacturing/inquiry-content'),
  saveInquiryContent: (content: InquiryPageContent) =>
    fetchApi<InquiryPageContent>('/api/admin/manufacturing/inquiry-content', {
      method: 'PUT',
      body: JSON.stringify(content),
    }),

  // Admin
  getInquiryForm: () =>
    fetchApi<ManufacturingFormDto>('/api/admin/manufacturing/inquiry-form'),
  saveInquiryForm: (data: ManufacturingFormSaveRequest) =>
    fetchApi<ManufacturingFormDto>('/api/admin/manufacturing/inquiry-form', {
      method: 'PUT',
      body: JSON.stringify(data),
    }),
  listInquiries: (status?: string) => {
    const q = status ? `?status=${encodeURIComponent(status)}` : '';
    return fetchApi<ManufacturingInquiryDto[]>(`/api/admin/manufacturing/inquiries${q}`);
  },
  getInquiry: (id: number) =>
    fetchApi<ManufacturingInquiryDto>(`/api/admin/manufacturing/inquiries/${id}`),
  updateInquiryStatus: (id: number, status: string, note?: string) =>
    fetchApi<ManufacturingInquiryDto>(`/api/admin/manufacturing/inquiries/${id}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status, note }),
    }),
  updateInquiryStage: (id: number, stage?: string, status?: string, note?: string) =>
    fetchApi<ManufacturingInquiryDto>(`/api/admin/manufacturing/inquiries/${id}/stage`, {
      method: 'PATCH',
      body: JSON.stringify({ stage, status, note }),
    }),

  // Admin — company profile (branding for quotes)
  getCompanyProfile: () =>
    fetchApi<CompanyProfile | null>('/api/admin/manufacturing/company-profile'),
  saveCompanyProfile: (profile: CompanyProfile) =>
    fetchApi<CompanyProfile>('/api/admin/manufacturing/company-profile', {
      method: 'PUT',
      body: JSON.stringify(profile),
    }),
  getPortalSettings: () =>
    fetchApi<PortalAdminSettings>('/api/admin/manufacturing/portal-settings'),
  savePortalSettings: (settings: PortalAdminSettings) =>
    fetchApi<PortalAdminSettings>('/api/admin/manufacturing/portal-settings', {
      method: 'PUT',
      body: JSON.stringify(settings),
    }),

  // Admin — quotations
  listQuotes: (template?: boolean) => {
    const q = template === undefined ? '' : `?template=${template}`;
    return fetchApi<ManufacturingQuoteDto[]>(`/api/admin/manufacturing/quotes${q}`);
  },
  getQuote: (id: number) =>
    fetchApi<ManufacturingQuoteDto>(`/api/admin/manufacturing/quotes/${id}`),
  getQuoteByReference: (reference: string) =>
    fetchApi<ManufacturingQuoteDto>(`/api/admin/manufacturing/quotes/by-reference/${encodeURIComponent(reference)}`),
  createQuote: (data: ManufacturingQuoteSaveRequest) =>
    fetchApi<ManufacturingQuoteDto>('/api/admin/manufacturing/quotes', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  updateQuote: (id: number, data: ManufacturingQuoteSaveRequest) =>
    fetchApi<ManufacturingQuoteDto>(`/api/admin/manufacturing/quotes/${id}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    }),
  duplicateQuote: (id: number, opts?: { title?: string; inquiryId?: number; clientName?: string; clientEmail?: string; clientPhone?: string }) =>
    fetchApi<ManufacturingQuoteDto>(`/api/admin/manufacturing/quotes/${id}/duplicate`, {
      method: 'POST',
      body: JSON.stringify(opts ?? {}),
    }),
  deleteQuote: (id: number) =>
    fetchApi<{ ok: boolean }>(`/api/admin/manufacturing/quotes/${id}`, {
      method: 'DELETE',
    }),
  sendQuote: (id: number, opts?: { message?: string; pdfBase64?: string }) =>
    fetchApi<ManufacturingQuoteDto>(`/api/admin/manufacturing/quotes/${id}/send`, {
      method: 'POST',
      body: JSON.stringify({ message: opts?.message, pdfBase64: opts?.pdfBase64 }),
    }),
  /** Convert a standalone quote (no linked inquiry — e.g. a WhatsApp lead) into a project. */
  convertQuoteToProject: (id: number) =>
    fetchApi<ManufacturingProjectDto>(`/api/admin/manufacturing/quotes/${id}/convert-to-project`, {
      method: 'POST',
    }),
};

// ===============================
// Media API
// ===============================
export interface LinkPreview {
  url: string;
  title?: string | null;
  description?: string | null;
  image?: string | null;
  siteName?: string | null;
  favicon?: string | null;
}

export const mediaApi = {
  /** Guests/customers: public endpoint, no admin login needed. */
  uploadPublic: (file: File, folder: string = 'public-uploads') => uploadPublicFile(file, folder),
  upload: async (file: File, folder: string = 'banners'): Promise<string> => {
    // Client-side file size validation (10MB)
    const MAX_FILE_SIZE = 10 * 1024 * 1024; // 10MB
    if (file.size > MAX_FILE_SIZE) {
      throw new Error(`File size exceeds 10MB limit. File size: ${(file.size / (1024 * 1024)).toFixed(2)}MB. Maximum allowed: 10MB`);
    }
    
    const formData = new FormData();
    formData.append('file', file);
    formData.append('folder', folder);
    
    const token = localStorage.getItem('adminToken') || localStorage.getItem('authToken');
    
    let response: Response;
    try {
      response = await fetch(`${API_BASE_URL}/api/admin/media/upload`, {
        method: 'POST',
        headers: token ? { 'Authorization': `Bearer ${token}` } : {},
        body: formData,
      });
    } catch {
      throw new Error('Upload failed. Please check your connection and try again.');
    }
    
    if (!response.ok) {
      throw await uploadErrorFrom(response, 'Failed to upload image');
    }
    
    const data = await response.json();
    return data.url;
  },

  /**
   * For a non-image binary (PDF, etc.) — hits /api/admin/media/upload-file, which
   * routes to CloudinaryService.uploadFile (resource_type "auto", no crop/resize
   * transform), NOT the image pipeline `upload()` above uses. A generated quote
   * PDF sent through the image endpoint was silently cropped/rasterized to a
   * single 800x800 page by Cloudinary's image transform — this is what actually
   * reaches WhatsApp/notifications, so it must never go through `upload()`.
   */
  uploadFile: async (file: File, folder: string = 'files'): Promise<string> => {
    const MAX_FILE_SIZE = 10 * 1024 * 1024; // 10MB
    if (file.size > MAX_FILE_SIZE) {
      throw new Error(`File size exceeds 10MB limit. File size: ${(file.size / (1024 * 1024)).toFixed(2)}MB. Maximum allowed: 10MB`);
    }

    const formData = new FormData();
    formData.append('file', file);
    formData.append('folder', folder);

    const token = localStorage.getItem('adminToken') || localStorage.getItem('authToken');

    const response = await fetch(`${API_BASE_URL}/api/admin/media/upload-file`, {
      method: 'POST',
      headers: token ? { 'Authorization': `Bearer ${token}` } : {},
      body: formData,
    });

    if (!response.ok) {
      const errorText = await response.text().catch(() => '');
      let message = errorText || 'Upload failed';
      try {
        const parsed = JSON.parse(errorText) as { error?: string };
        message = parsed.error || message;
      } catch {
        /* keep raw text */
      }
      throw new Error(message);
    }

    const data = await response.json();
    return data.url;
  },

  listAll: (folder?: string) => {
    const url = folder ? `/api/admin/media/list?folder=${folder}` : '/api/admin/media/list';
    return fetchApi<{ images: any[]; count: number }>(url);
  },
  
  delete: (imageUrl: string) => fetchApi<{ message: string }>(`/api/admin/media/delete?url=${encodeURIComponent(imageUrl)}`, { method: 'DELETE' }),

  /**
   * Fetch Open Graph / SEO metadata for a URL (chat link-preview cards).
   * Returns null if the server has no usable preview (204) or the request fails —
   * callers should treat null as "no card, just show the link".
   */
  linkPreview: async (url: string): Promise<LinkPreview | null> => {
    try {
      const adminToken = localStorage.getItem('adminToken');
      const authToken = localStorage.getItem('authToken');
      const token = authToken || adminToken;
      const res = await fetch(`${API_BASE_URL}/api/link-preview?url=${encodeURIComponent(url)}`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!res.ok || res.status === 204) return null;
      const data = (await res.json()) as LinkPreview;
      return data && (data.title || data.description || data.image) ? data : null;
    } catch {
      return null;
    }
  },
  
  bulkDelete: async (urls: string[]): Promise<{ success: string[]; failed: Array<{ url: string; error: string }> }> => {
    const token = localStorage.getItem('adminToken');
    const response = await fetch(`${API_BASE_URL}/api/admin/media/bulk-delete`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { 'Authorization': `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({ urls }),
    });
    
    if (!response.ok) {
      const error = await response.text();
      throw new Error(error || 'Failed to delete images');
    }
    
    return await response.json();
  },
};

// ===============================
// FAQ API
// ===============================
export const faqApi = {
  getAll: (category?: string) => fetchApi<any[]>(`/api/faqs${category ? `?category=${category}` : ''}`),
  getCategories: () => fetchApi<string[]>('/api/faqs/categories'),
  
  // Admin
  getAllAdmin: () => fetchApi<any[]>('/api/admin/faqs'),
  create: (data: any) => fetchApi<any>('/api/admin/faqs', { method: 'POST', body: JSON.stringify(data) }),
  update: (id: number, data: any) => fetchApi<any>(`/api/admin/faqs/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  reorder: (ids: number[]) => fetchApi<void>('/api/admin/faqs/reorder', { method: 'PUT', body: JSON.stringify({ ids }) }),
  delete: (id: number) => fetchApi<void>(`/api/admin/faqs/${id}`, { method: 'DELETE' }),
};

// ===============================
// Custom Config API
// ===============================
export const customConfigApi = {
  getConfig: () => fetchApi<any>('/api/custom-config'),
  getPublicConfig: () => fetchApi<any>('/api/custom-config'),
  async uploadReferenceImage(file: File): Promise<{ url: string }> {
    const formData = new FormData();
    formData.append('file', file);
    const res = await fetch(`${API_BASE_URL}/api/custom-design-requests/upload-reference`, {
      method: 'POST',
      body: formData,
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error((err as { error?: string }).error || `Upload failed: ${res.status}`);
    }
    const data = await res.json();
    return { url: (data as { url?: string }).url ?? '' };
  },
  submitDesignRequest: (data: any) => fetchApi<any>('/api/custom-design-requests', { method: 'POST', body: JSON.stringify(data) }),
  
  // Admin
  getAdminConfig: () => fetchApi<any>('/api/admin/custom-config'),
  updateConfig: (data: any) => fetchApi<any>('/api/admin/custom-config', { method: 'PUT', body: JSON.stringify(data) }),
  createFormField: (data: any) => fetchApi<any>('/api/admin/custom-config/fields', { method: 'POST', body: JSON.stringify(data) }),
  updateFormField: (id: number, data: any) => fetchApi<any>(`/api/admin/custom-config/fields/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteFormField: (id: number) => fetchApi<void>(`/api/admin/custom-config/fields/${id}`, { method: 'DELETE' }),
  
  getDesignRequests: () => fetchApi<any[]>('/api/admin/custom-design-requests'),
  updateDesignRequestStatus: (id: number, status: string, adminNotes?: string) => 
    fetchApi<any>(`/api/admin/custom-design-requests/${id}`, { method: 'PUT', body: JSON.stringify({ status, adminNotes }) }),
};

// ===============================
// Cart API
// ===============================
export const cartApi = {
  getCart: (state?: string, couponCode?: string, country?: string) => {
    const params = new URLSearchParams();
    if (state) params.set('state', state);
    if (couponCode) params.set('couponCode', couponCode);
    if (country) params.set('country', country);
    const query = params.toString();
    return fetchApi<any>(`/api/cart${query ? `?${query}` : ''}`);
  },
  addItem: (data: any) => {
    // Ensure customProductId is included if it's a custom product
    return fetchApi<any>('/api/cart', { method: 'POST', body: JSON.stringify(data) });
  },
  updateItem: (itemId: number, quantity: number) => fetchApi<any>(`/api/cart/${itemId}`, { method: 'PUT', body: JSON.stringify({ quantity }) }),
  /** Full update of a CUSTOM cart item (design, fabric, variants, form, quantity, prices). */
  updateItemFull: (itemId: number, data: any) =>
    fetchApi<any>(`/api/cart/items/${itemId}`, { method: 'PUT', body: JSON.stringify(data) }),
  removeItem: (itemId: number) => fetchApi<void>(`/api/cart/${itemId}`, { method: 'DELETE' }),
  clearCart: () => fetchApi<void>('/api/cart', { method: 'DELETE' }),
  getCartCount: () => fetchApi<{ count: number }>('/api/cart/count'),
  /**
   * Server-authoritative pricing for a user's full cart snapshot.
   * Body: `{ userEmail?: string, items: CartLine[] }` — items are priced together
   * (fabric slabs aggregate across lines). Each returned item includes `breakdown`.
   */
  previewPricing: (payload: {
    userEmail?: string | null;
    items: Array<{
      productType: string;
      productId: number;
      productName?: string;
      productImage?: string;
      fabricId?: number;
      designId?: number;
      quantity?: number;
      unitPrice?: number;
      fabricPrice?: number;
      designPrice?: number;
      variants?: Record<string, string>;
      variantSelections?: Record<string, any>;
      customFormData?: Record<string, any>;
    }>;
  } | Array<{
    productType: string;
    productId: number;
    fabricId?: number;
    designId?: number;
    quantity?: number;
    unitPrice?: number;
    fabricPrice?: number;
    designPrice?: number;
    variants?: Record<string, string>;
    variantSelections?: Record<string, any>;
    customFormData?: Record<string, any>;
  }>) => {
    const body = Array.isArray(payload) ? { items: payload } : payload;
    return fetchApi<any>('/api/cart/pricing-preview', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  },
};

// ===============================
// Checkout quote API
// ===============================
/** Server ledger for checkout: discounts → taxable → GST → shipping → total. */
export type CheckoutDiscountContribution = {
  cartItemId?: number;
  productName?: string;
  quantity?: number;
  perUnit?: number;
  amount?: number;
};

export type CheckoutDiscountLine = {
  type?: 'FABRIC_SLAB' | 'COUPON' | string;
  label?: string;
  detail?: string;
  amount?: number;
  contributions?: CheckoutDiscountContribution[];
};

export type CheckoutQuote = {
  items?: any[];
  itemCount?: number;
  subtotal?: number;
  discounts?: CheckoutDiscountLine[];
  fabricDiscountTotal?: number;
  couponDiscount?: number;
  appliedCouponCode?: string | null;
  couponMessage?: string | null;
  taxableAmount?: number;
  gst?: number;
  shipping?: number;
  total?: number;
};

export const checkoutApi = {
  /**
   * Full checkout ledger for the signed-in user's cart.
   * Cart stays raw; this is where fabric slabs, coupon, GST and shipping are computed.
   */
  getQuote: (params?: { couponCode?: string; country?: string }) => {
    const search = new URLSearchParams();
    if (params?.couponCode) search.set('couponCode', params.couponCode);
    if (params?.country) search.set('country', params.country);
    const query = search.toString();
    return fetchApi<CheckoutQuote>(`/api/checkout/quote${query ? `?${query}` : ''}`);
  },
};

// ===============================
// Save For Later API
// ===============================
export const saveForLaterApi = {
  getList: () => fetchApi<any[]>('/api/save-for-later'),
  moveToSaveForLater: (cartItemId: number) =>
    fetchApi<any>('/api/save-for-later', {
      method: 'POST',
      body: JSON.stringify({ cartItemId }),
    }),
  moveToCart: (id: number) =>
    fetchApi<void>(`/api/save-for-later/${id}/move-to-cart`, { method: 'POST' }),
  remove: (id: number) =>
    fetchApi<void>(`/api/save-for-later/${id}`, { method: 'DELETE' }),
};

// ===============================
// Wishlist API
// ===============================
export const wishlistApi = {
  getWishlist: () => fetchApi<any[]>('/api/wishlist'),
  addItem: (data: {
    productType: string;
    productId: number;
    productName?: string;
    productImage?: string;
    designId?: number;
    fabricId?: number;
    fabricPrice?: number;
    designPrice?: number;
    uploadedDesignUrl?: string;
    variants?: Record<string, string>;
    variantSelections?: Record<string, any>;
    customFormData?: Record<string, any>;
    quantity?: number;
    unitPrice?: number;
  }) => 
    fetchApi<any>('/api/wishlist', { method: 'POST', body: JSON.stringify(data) }),
  removeItem: (itemId: number) => fetchApi<void>(`/api/wishlist/${itemId}`, { method: 'DELETE' }),
  removeByProduct: (productType: string, productId: number) => 
    fetchApi<void>(`/api/wishlist/product?productType=${productType}&productId=${productId}`, { method: 'DELETE' }),
  checkItem: (productType: string, productId: number) => 
    fetchApi<{ inWishlist: boolean }>(`/api/wishlist/check?productType=${productType}&productId=${productId}`),
};

// ===============================
// Order API
// ===============================
export const orderApi = {
  createOrder: (data: any) =>
    // Guest checkout (guestEmail present) is sent anonymously; the backend keys off guestEmail.
    fetchApi<any>('/api/orders', {
      method: 'POST',
      body: JSON.stringify(data),
      skipAuth: !!data.guestEmail,
    }),
  getUserOrders: () => fetchApi<any[]>('/api/orders'),
  getOrderById: (id: number) => fetchApi<any>(`/api/orders/${id}`),
  getOrderByConfirmationToken: (token: string) =>
    fetchApi<any>(`/api/orders/confirm/${encodeURIComponent(token)}`),
  /** Get S3 download URL for a digital order item. Backend validates order is PAID. Returns URL — open in browser to download from S3 (no ZIP). */
  getDigitalDownloadUrl: async (orderId: number, productId: number, confirmationToken?: string): Promise<string> => {
    const token = localStorage.getItem('authToken');
    const qs = confirmationToken ? `?token=${encodeURIComponent(confirmationToken)}` : '';
    const response = await fetch(`${API_BASE_URL}/api/orders/${orderId}/digital-download/${productId}${qs}`, {
      method: 'GET',
      headers: token ? { 'Authorization': `Bearer ${token}` } : {},
    });
    if (!response.ok) {
      if (response.status === 403) throw new Error('Download available only after payment is confirmed.');
      throw new Error('Failed to get download link');
    }
    const data = await response.json();
    return data.downloadUrl;
  },

  // Admin
  getAllOrders: (status?: string) => fetchApi<any[]>(`/api/admin/orders${status ? `?status=${status}` : ''}`),
  
  getAllOrdersPaginated: (params: {
    page?: number;
    size?: number;
    sortBy?: string;
    sortDir?: 'asc' | 'desc';
    status?: string;
    paymentStatus?: string;
    search?: string;
    startDate?: string;
    endDate?: string;
  }) => {
    const searchParams = new URLSearchParams();
    if (params.page !== undefined) searchParams.set('page', params.page.toString());
    if (params.size !== undefined) searchParams.set('size', params.size.toString());
    if (params.sortBy) searchParams.set('sortBy', params.sortBy);
    if (params.sortDir) searchParams.set('sortDir', params.sortDir);
    if (params.status && params.status !== 'all') searchParams.set('status', params.status);
    if (params.paymentStatus && params.paymentStatus !== 'all') searchParams.set('paymentStatus', params.paymentStatus);
    if (params.search) searchParams.set('search', params.search);
    if (params.startDate) searchParams.set('startDate', params.startDate);
    if (params.endDate) searchParams.set('endDate', params.endDate);
    return fetchApi<{
      content: any[];
      totalElements: number;
      totalPages: number;
      number: number;
      size: number;
      first: boolean;
      last: boolean;
    }>(`/api/admin/orders/paginated?${searchParams}`);
  },
  
  getOrderStats: () => fetchApi<{
    totalOrders: number;
    pendingOrders: number;
    confirmedOrders: number;
    processingOrders: number;
    shippedOrders: number;
    deliveredOrders: number;
    cancelledOrders: number;
    paidOrders: number;
    pendingPayments: number;
    failedPayments: number;
  }>('/api/admin/orders/stats'),
  getOrderByIdAdmin: (id: number) => fetchApi<any>(`/api/admin/orders/${id}`),
  updateOrderStatus: (id: number, status: string, customStatus?: string, customMessage?: string, skipWhatsApp?: boolean) =>
    fetchApi<any>(`/api/admin/orders/${id}/status`, { 
      method: 'PUT', 
      body: JSON.stringify({ 
        status, 
        customStatus, 
        customMessage, 
        skipWhatsApp: skipWhatsApp || false 
      }) 
    }),
  updatePaymentStatus: (id: number, paymentStatus: string, paymentId?: string, paymentAmount?: number) => 
    fetchApi<any>(`/api/admin/orders/${id}/payment`, { 
      method: 'PUT', 
      body: JSON.stringify({ paymentStatus, paymentId, paymentAmount }) 
    }),
  retrySwipeInvoice: (id: number) => 
    fetchApi<any>(`/api/admin/orders/${id}/retry-swipe-invoice`, { method: 'POST' }),
  checkSwipeInvoice: (id: number) => 
    fetchApi<any>(`/api/admin/orders/${id}/check-swipe-invoice`),
  updateOrderShippingAddressAdmin: (id: number, shippingAddress: any) =>
    fetchApi<any>(`/api/admin/orders/${id}/address`, { method: 'PUT', body: JSON.stringify({ shippingAddress }) }),
  updateOrderBillingAddressAdmin: (id: number, billingAddress: any) =>
    fetchApi<any>(`/api/admin/orders/${id}/billing-address`, { method: 'PUT', body: JSON.stringify({ billingAddress }) }),
  updateOrderNotes: (id: number, notes: string) =>
    fetchApi<any>(`/api/admin/orders/${id}/notes`, { method: 'PUT', body: JSON.stringify({ notes }) }),
  updateCancellationInfo: (id: number, cancellationReason: string, cancelledBy: string) =>
    fetchApi<any>(`/api/admin/orders/${id}/cancellation`, { 
      method: 'PUT', 
      body: JSON.stringify({ cancellationReason, cancelledBy }) 
    }),
  updateRefundInfo: (id: number, data: { refundAmount?: number; refundDate?: string; refundTransactionId?: string; refundReason?: string }) =>
    fetchApi<any>(`/api/admin/orders/${id}/refund`, { 
      method: 'PUT', 
      body: JSON.stringify(data) 
    }),
  updateOrderItem: (orderId: number, itemId: number, data: {
    quantity?: number;
    price?: number;
    name?: string;
    variants?: Record<string, unknown>;
    customData?: Record<string, unknown>;
  }) =>
    fetchApi<any>(`/api/admin/orders/${orderId}/items/${itemId}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    }),
  updateOrderPricing: (id: number, data: { subtotal?: number; gst?: number; shipping?: number; total?: number }) =>
    fetchApi<any>(`/api/admin/orders/${id}/pricing`, { 
      method: 'PUT', 
      body: JSON.stringify(data) 
    }),
  recalculateOrderTotals: (id: number) =>
    fetchApi<any>(`/api/admin/orders/${id}/recalculate`, { method: 'POST' }),
  getPaymentHistory: (id: number) =>
    fetchApi<any[]>(`/api/admin/orders/${id}/payment-history`),
  addPaymentHistory: (id: number, data: any) =>
    fetchApi<any>(`/api/admin/orders/${id}/payment-history`, { 
      method: 'POST', 
      body: JSON.stringify(data) 
    }),
  getAuditLog: (id: number) =>
    fetchApi<any[]>(`/api/admin/orders/${id}/audit-log`),
};

// ===============================
// Business Config API
// ===============================
export const businessConfigApi = {
  getConfig: () => fetchApi<any>('/api/admin/business-config'),
  getConfigWithApiKey: () => fetchApi<any>('/api/admin/business-config/with-keys'),
  updateConfig: (data: any) => fetchApi<any>('/api/admin/business-config', { method: 'PUT', body: JSON.stringify(data) }),
};

export const paymentConfigApi = {
  getConfig: () => fetchApi<any>('/api/admin/payment-config'),
  getConfigWithSecrets: () => fetchApi<any>('/api/admin/payment-config/with-secrets'),
  updateConfig: (data: any) => fetchApi<any>('/api/admin/payment-config', {
    method: 'PUT',
    body: JSON.stringify(data)
  }),
};

export const whatsappApi = {
  // Logs of WhatsApp sends for one order (Order detail)
  getLogsByOrder: (orderId: number) => fetchApi<any[]>(`/api/admin/whatsapp/logs/order/${orderId}`),

  // Custom statuses (used by Order detail status dropdown)
  getCustomStatuses: () => fetchApi<any[]>('/api/admin/whatsapp/custom-statuses'),
};

// ===============================
// WhatsApp Cloud API (sara-whatsapp-service via the backend gateway)
// ===============================
export interface WaCloudMessage {
  id: string;
  clientMessageId: string;
  event: string | null;
  templateKey: string;
  to: string;
  status: 'QUEUED' | 'SENDING' | 'SENT' | 'DELIVERED' | 'READ' | 'FAILED' | 'SKIPPED' | string;
  skipReason: string | null;
  provider: string | null;
  providerMessageId: string | null;
  priority: string;
  attempts: number;
  errorCode: string | null;
  errorMessage: string | null;
  createdAt: string;
  sentAt: string | null;
  deliveredAt: string | null;
  readAt: string | null;
  expiresAt: string | null;
}
export interface WaCloudInbound {
  id: string;
  from: string;
  name?: string | null;
  type: string;
  text?: string | null;
  optedOut: boolean;
  receivedAt: string;
}

export interface WaCloudInboundQuery {
  page?: number;
  size?: number;
  q?: string;
  from?: string;
  type?: string;
  optedOut?: string;
  since?: string;
  until?: string;
  sort?: string;
  dir?: string;
}

export interface WaCloudPage<T> {
  content: T[];
  page: number;
  size: number;
  totalElements: number;
  totalPages: number;
}
export interface WaCloudMessageEvent {
  id: string;
  messageId: string;
  status: string;
  at: string;
  errorCode: string | null;
  detail: string | null;
}
export interface WaCloudTemplate {
  id: string;
  key: string;
  metaName: string;
  language: string;
  category: 'UTILITY' | 'MARKETING' | 'AUTHENTICATION' | string;
  status: 'APPROVED' | 'PENDING' | 'REJECTED' | 'PAUSED' | 'DISABLED' | string;
  quality: string | null;
  parameterFormat: string;
  headerType: string | null;
  bodyParameters: string[];
  /** The template's content as Meta holds it (header, body, footer, buttons). */
  components?: Array<Record<string, any>> | null;
  syncedAt: string | null;
  updatedAt: string | null;
}
export interface WaCloudBroadcast {
  id: string;
  name: string;
  kind: string;
  templateKey: string;
  status: 'DRAFT' | 'SCHEDULED' | 'RUNNING' | 'PAUSED' | 'COMPLETED' | 'CANCELLED' | string;
  scheduledAt: string | null;
  startedAt: string | null;
  completedAt: string | null;
  recipientsListed: number;
  tags: string[] | null;
  allContacts: boolean;
  messagesCreated: number;
  counts: Record<string, number>;
  createdAt: string;
}
export interface WaCloudMessageQuery {
  page?: number;
  size?: number;
  q?: string;
  status?: string;
  templateKey?: string;
  from?: string;
  until?: string;
  sort?: string;
  dir?: 'asc' | 'desc';
}
export interface WaCloudCreateTemplate {
  key: string;
  name: string;
  language: string;
  category: 'UTILITY' | 'MARKETING' | 'AUTHENTICATION';
  /** Left out for login-code templates. */
  parameterFormat?: 'POSITIONAL';
  components: Array<Record<string, unknown>>;
}
export interface WaCloudCreateBroadcast {
  name: string;
  templateKey: string;
  parameters?: { variables: Record<string, string> };
  recipients?: Array<{ to: string; variables?: Record<string, string> }>;
  tags?: string[];
  allContacts?: boolean;
  scheduledAt?: string;
}

export interface WaCloudCustomer { name?: string; email?: string; phone: string; source: string; }
export interface WaCloudCustomerAudience {
  customers: WaCloudCustomer[]; sources: Record<string, number>; withoutPhone: number; unsubscribed: number;
}
export interface WaCloudUsageRow { count: number; cost: number; }
export interface WaCloudUsage {
  from: string; to: string; month?: string | null; zone: string; currency: string; rateSource: string; gstPercent: number;
  deliveredMessages: number; estimatedCost: number; estimatedGst: number; estimatedTotal: number; unpricedMessages: number;
  notCharged: { failed: number; skipped: number; waitingForDelivery: number };
  byCategory: Array<WaCloudUsageRow & { category: string }>;
  byMarket: Array<WaCloudUsageRow & { market: string; callingCode?: string | null }>;
  daily: Array<WaCloudUsageRow & { date: string }>;
  note: string;
}
export interface WaCloudRates {
  source: string; effectiveFrom: string; currency: string; customRateCardActive: boolean; gstPercent: number;
  markets: Array<{ market: string; callingCodes: string[]; marketing: number; utility: number; authentication: number }>;
  officialPricingUrl: string; billingUrl: string; howBilled: string[];
}
const waCloud = '/api/admin/whatsapp-cloud';
const waQuery = (params: Record<string, string | number | undefined>) => {
  const qs = new URLSearchParams();
  Object.entries(params).forEach(([k, v]) => {
    if (v !== undefined && v !== '') qs.set(k, String(v));
  });
  const text = qs.toString();
  return text ? `?${text}` : '';
};

export interface WaCloudSendMessage {
  clientMessageId: string;
  templateKey: string;
  to: string;
  parameters?: {
    variables?: Record<string, string>;
    header?: { type: string; value: string; filename?: string };
    buttons?: Array<{ index: number; subType: string; value: string }>;
  };
}

export interface WaCloudPlatformTemplate {
  key: string;
  label: string;
  name: string;
  variables: number;
  document: boolean;
}

export const whatsappCloudApi = {
  /** Templates the platform itself sends: fixed names and how many variables each must keep. */
  platformTemplates: () => fetchApi<WaCloudPlatformTemplate[]>(`${waCloud}/platform-templates`),
  // Messages
  sendMessage: (data: WaCloudSendMessage) =>
    fetchApi<WaCloudMessage>(`${waCloud}/messages`, { method: 'POST', body: JSON.stringify(data) }),
  listMessages: (query: WaCloudMessageQuery) =>
    fetchApi<WaCloudPage<WaCloudMessage>>(`${waCloud}/messages${waQuery({ ...query })}`),
  listInbound: (query: WaCloudInboundQuery) =>
    fetchApi<WaCloudPage<WaCloudInbound>>(`${waCloud}/inbound${waQuery({ ...query })}`),
  getMessageEvents: (id: string) => fetchApi<WaCloudMessageEvent[]>(`${waCloud}/messages/${id}/events`),
  retryMessage: (id: string) => fetchApi<WaCloudMessage>(`${waCloud}/messages/${id}/retry`, { method: 'POST' }),

  // Templates
  listTemplates: () => fetchApi<WaCloudTemplate[]>(`${waCloud}/templates`),
  syncTemplates: () => fetchApi<{ synced: number }>(`${waCloud}/templates/sync`, { method: 'POST' }),
  createTemplate: (data: WaCloudCreateTemplate) =>
    fetchApi<WaCloudTemplate>(`${waCloud}/templates`, { method: 'POST', body: JSON.stringify(data) }),
  updateTemplate: (key: string, data: { components: Array<Record<string, unknown>>; category?: string }) =>
    fetchApi<WaCloudTemplate>(`${waCloud}/templates/${encodeURIComponent(key)}/components`, { method: 'PUT', body: JSON.stringify(data) }),
  /** Uploads a sample file for a media header and returns the handle WhatsApp needs. */
  uploadTemplateSample: async (file: File): Promise<{ handle: string }> => {
    const formData = new FormData();
    formData.append('file', file);
    const token = localStorage.getItem('adminToken');
    let response: Response;
    try {
      response = await fetch(`${API_BASE_URL}${waCloud}/templates/media`, {
        method: 'POST',
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        body: formData,
      });
    } catch {
      throw new Error('Upload failed. Please check your connection and try again.');
    }
    const text = await response.text();
    if (!response.ok) {
      let message = 'The sample file could not be uploaded.';
      try { message = JSON.parse(text).message || message; } catch { /* keep default */ }
      throw new Error(message);
    }
    return JSON.parse(text);
  },
  deleteTemplate: (key: string) =>
    fetchApi<{ deleted: string }>(`${waCloud}/templates/${encodeURIComponent(key)}`, { method: 'DELETE' }),

  // Pricing: what has been spent (an estimate) and Meta's rates
  getUsage: (range: { month?: string; from?: string; to?: string }) =>
    fetchApi<WaCloudUsage>(`${waCloud}/usage${waQuery({ ...range })}`),
  getUsageRates: () => fetchApi<WaCloudRates>(`${waCloud}/usage/rates`),
  getBillingLink: () => fetchApi<{ url: string }>(`${waCloud}/usage/billing-link`),

  // Customers from the platform (store accounts and manufacturing portal), one row per phone
  getCustomerAudience: (source = 'ALL') =>
    fetchApi<WaCloudCustomerAudience>(`${waCloud}/customers${waQuery({ source })}`),
  importContacts: (contacts: Array<{ phone: string; name?: string; optIn?: boolean }>, source = 'broadcast') =>
    fetchApi<{ created: number; updated: number; skipped: number }>(`${waCloud}/contacts/import`, {
      method: 'POST', body: JSON.stringify({ contacts, source }),
    }),

  // Broadcasts
  listBroadcasts: (page = 0, size = 15) =>
    fetchApi<WaCloudPage<WaCloudBroadcast>>(`${waCloud}/broadcasts${waQuery({ page, size })}`),
  createBroadcast: (data: WaCloudCreateBroadcast) =>
    fetchApi<WaCloudBroadcast>(`${waCloud}/broadcasts`, { method: 'POST', body: JSON.stringify(data) }),
  getBroadcast: (id: string) => fetchApi<WaCloudBroadcast>(`${waCloud}/broadcasts/${id}`),
  broadcastAction: (id: string, action: 'start' | 'pause' | 'resume' | 'cancel') =>
    fetchApi<WaCloudBroadcast>(`${waCloud}/broadcasts/${id}/${action}`, { method: 'POST' }),
  broadcastRecipients: (id: string, page = 0, size = 15, status?: string) =>
    fetchApi<WaCloudPage<WaCloudMessage>>(`${waCloud}/broadcasts/${id}/recipients${waQuery({ page, size, status })}`),
};

// ===============================
// Notification Center API (unified email/WhatsApp/push delivery history)
// ===============================
export interface NotificationLogDto {
  id: number;
  jobId: string;
  channel: 'EMAIL' | 'WHATSAPP' | 'PUSH' | 'SMS';
  recipient: string;
  status: 'SUCCESS' | 'FAILED';
  error: string | null;
  title: string | null;
  body: string | null;
  senderApp: string | null;
  createdAt: string;
}

export interface NotificationLogPage {
  content: NotificationLogDto[];
  totalElements: number;
  totalPages: number;
  number: number; // current page (0-based)
  size: number;
}

// Named *Log*Api, not notificationApi — that name is already taken below by the
// admin-header "New Inquiry/Order" alert-counts API (a different, older feature).
export const notificationLogApi = {
  getLogs: (params: { channel?: string; status?: string; recipient?: string; page?: number; size?: number }) => {
    const q = new URLSearchParams();
    if (params.channel) q.set('channel', params.channel);
    if (params.status) q.set('status', params.status);
    if (params.recipient) q.set('recipient', params.recipient);
    q.set('page', String(params.page ?? 0));
    q.set('size', String(params.size ?? 50));
    return fetchApi<NotificationLogPage>(`/api/admin/notifications/logs?${q.toString()}`);
  },
  getLogsByJob: (jobId: string) => fetchApi<NotificationLogPage>(`/api/admin/notifications/logs/job/${encodeURIComponent(jobId)}`),
};

// ===============================
// Broadcast Composer API (admin-authored ad-hoc push+email blast)
// ===============================
export interface BroadcastPreview {
  count: number;
  sample: string[];
}

export interface BroadcastSendParams {
  targetType: 'SINGLE' | 'TAG' | 'ALL';
  targetValue?: string;
  title: string;
  body: string;
  actionLabel?: string;
  actionLink?: string;
  image?: File | null;
}

export const broadcastApi = {
  getTags: () => fetchApi<string[]>('/api/admin/notifications/broadcast/tags'),

  preview: (targetType: string, targetValue?: string) => {
    const q = new URLSearchParams({ targetType });
    if (targetValue) q.set('targetValue', targetValue);
    return fetchApi<BroadcastPreview>(`/api/admin/notifications/broadcast/preview?${q.toString()}`);
  },

  // Multipart upload — bypasses fetchApi entirely. fetchApi hardcodes
  // Content-Type: application/json and JSON.parses the body for its console log, both of
  // which break on a FormData body (the browser must set its own multipart boundary).
  send: async (params: BroadcastSendParams) => {
    const form = new FormData();
    form.set('targetType', params.targetType);
    if (params.targetValue) form.set('targetValue', params.targetValue);
    form.set('title', params.title);
    form.set('body', params.body);
    if (params.actionLabel) form.set('actionLabel', params.actionLabel);
    if (params.actionLink) form.set('actionLink', params.actionLink);
    if (params.image) form.set('image', params.image);

    const adminToken = localStorage.getItem('adminToken');
    const authToken = localStorage.getItem('authToken');
    const token = adminToken || authToken;

    const res = await fetch(`${API_BASE_URL}/api/admin/notifications/broadcast/send`, {
      method: 'POST',
      headers: token ? { Authorization: `Bearer ${token}` } : undefined,
      body: form,
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({ error: res.statusText }));
      throw new Error(err.error || 'Broadcast send failed');
    }
    return res.json() as Promise<{ sent: number }>;
  },
};


// ===============================
// Coupon API
// ===============================
export const couponApi = {
  /** Eligible coupons for current user and order total. Requires authentication. */
  getEligible: (orderTotal: number) =>
    fetchApi<any[]>(`/api/coupons/eligible?orderTotal=${encodeURIComponent(String(orderTotal))}`),
  validate: (code: string, orderTotal: number, userEmail?: string) =>
    fetchApi<any>('/api/coupons/validate', { method: 'POST', body: JSON.stringify({ code, orderTotal, userEmail }) }),
  // Admin
  getAll: () => fetchApi<any[]>('/api/admin/coupons'),
  getById: (id: number) => fetchApi<any>(`/api/admin/coupons/${id}`),
  create: (data: any) => fetchApi<any>('/api/admin/coupons', { method: 'POST', body: JSON.stringify(data) }),
  update: (id: number, data: any) => fetchApi<any>(`/api/admin/coupons/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  delete: (id: number) => fetchApi<void>(`/api/admin/coupons/${id}`, { method: 'DELETE' }),
};

// ===============================
// Shipping API (quantity slabs)
// ===============================
export const shippingApi = {
  /** Guest checkout: India = total quantity from items, then slab; non-India = 0. */
  calculateForItems: (country: string, items: Array<{ productId: number; productType: string; quantity: number }>) =>
    fetchApi<{ shipping: number }>('/api/shipping/calculate-for-items', {
      method: 'POST',
      body: JSON.stringify({ country, items }),
    }),
  getQuantitySlabs: () => fetchApi<Array<{ id: number; minQuantity: number; maxQuantity: number | null; shippingPrice: number; displayOrder: number }>>('/api/admin/shipping-quantity-slabs'),
  createQuantitySlab: (data: { minQuantity: number; maxQuantity?: number | null; shippingPrice: number; displayOrder?: number }) =>
    fetchApi<any>('/api/admin/shipping-quantity-slabs', { method: 'POST', body: JSON.stringify(data) }),
  updateQuantitySlab: (id: number, data: { minQuantity: number; maxQuantity?: number | null; shippingPrice: number; displayOrder?: number }) =>
    fetchApi<any>(`/api/admin/shipping-quantity-slabs/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteQuantitySlab: (id: number) => fetchApi<void>(`/api/admin/shipping-quantity-slabs/${id}`, { method: 'DELETE' }),
};

// ===============================
// Admin Auth API
// ===============================
export interface CurrentAdminDto {
  id: number;
  username: string;
  name?: string;
  email: string;
  whatsappNumber?: string | null;
  notificationType?: string | null;
  status: string;
  lastLogin?: string;
  readOnly?: boolean;
  mainAdmin?: boolean;
  /** Single assigned role (id/name). Permissions load via adminRolesApi.mine(). */
  role?: { id: number; name: string; description?: string; active?: boolean } | null;
}

export const adminAuthApi = {
  login: (email: string, password: string) =>
    fetchApi<any>('/api/admin/auth/login', { method: 'POST', body: JSON.stringify({ email, password }) }),
  forgotPassword: (email: string) =>
    fetchApi<{ message: string }>('/api/admin/auth/forgot-password', {
      method: 'POST',
      body: JSON.stringify({ email }),
    }),
  getResetPassword: (token: string) =>
    fetchApi<{ email: string; expiresAt: string }>(`/api/admin/auth/reset-password/${encodeURIComponent(token)}`),
  resetPassword: (body: { token: string; password: string; confirmPassword: string }) =>
    fetchApi<{ message: string }>('/api/admin/auth/reset-password', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  getCurrentAdmin: () => fetchApi<CurrentAdminDto>('/api/admin/auth/me'),
  /** Self-service — no super-admin permission needed, unlike adminUsersApi-style admin
   *  management endpoints. Sets the number AdminNotificationRouter/WhatsAppAdminNotifier
   *  actually sends this admin's notifications to. */
  updateOwnWhatsappNumber: (whatsappNumber: string) =>
    fetchApi<CurrentAdminDto>('/api/admin/auth/me/whatsapp-number', {
      method: 'PUT',
      body: JSON.stringify({ whatsappNumber }),
    }),
};

// ===============================
// Admin Users API
// ===============================
export const adminUsersApi = {
  getAll: (status?: string) => fetchApi<any[]>(`/api/admin/users${status ? `?status=${status}` : ''}`),
  getPage: (params: { page: number; size: number; q?: string; status?: string }) => {
    const sp = new URLSearchParams({ page: String(params.page), size: String(params.size) });
    if (params.q) sp.set('q', params.q);
    if (params.status) sp.set('status', params.status);
    return fetchApi<PagedResponse<any>>(`/api/admin/users/page?${sp}`);
  },
  getByEmail: (email: string) => fetchApi<any>(`/api/admin/users/${encodeURIComponent(email)}`),
  updateStatus: (email: string, status: string) => 
    fetchApi<any>(`/api/admin/users/${encodeURIComponent(email)}/status`, { method: 'PUT', body: JSON.stringify({ status }) }),
};

// ===============================
// Admin Dashboard API
// ===============================
export const dashboardApi = {
  getStats: () => fetchApi<any>('/api/admin/dashboard/stats'),
  getVisitorStats: () => fetchApi<{
    today: number;
    yesterday: number;
    thisWeek: number;
    prevWeek: number;
    thisMonth: number;
    threeMonths: number;
    sixMonths: number;
    oneYear: number;
  }>('/api/admin/dashboard/visitor-stats'),
};

// ===============================
// Advanced Analytics API (dashboard widgets)
// ===============================
export interface AnalyticsMetric {
  value: number;
  changePercent: number;
}
export interface AnalyticsSummary {
  totalSales: AnalyticsMetric;
  totalOrders: AnalyticsMetric;
  totalVisitors: AnalyticsMetric;
}
export interface RevenuePoint {
  date: string;
  label: string;
  revenue: number;
  orders: number;
}
export interface MonthlyTarget {
  target: number;
  revenue: number;
  achievedPercent: number;
  changePercent: number;
}
export interface CategorySales {
  categoryId: number;
  name: string;
  sales: number;
}
export interface TopCategories {
  totalSales: number;
  categories: CategorySales[];
}
export interface LocationCount {
  location: string;
  count: number;
  percent: number;
}
export interface ActiveUsers {
  totalActiveUsers: number;
  byCountry: LocationCount[];
  byState: LocationCount[];
}
export interface ConversionStage {
  name: string;
  value: number;
  estimated: boolean;
}
export interface Conversion {
  stages: ConversionStage[];
}
export interface TrafficSource {
  name: string;
  percent: number;
}
export interface TrafficSources {
  tracked: boolean;
  sources: TrafficSource[];
}

// ---- Extra analytics widget types (all real data) ----
export interface CountRow { label: string; count: number; percent: number; }
export interface CountAmountRow { label: string; count: number; amount: number; }
export interface OrderStatusBreakdown { totalOrders: number; statuses: CountRow[]; }
export interface PaymentBreakdown { payments: CountAmountRow[]; }
export interface ProductRow { productId: number; name: string; quantitySold: number; revenue: number; }
export interface TopProducts { products: ProductRow[]; }
export interface AovDto { averageOrderValue: number; paidOrders: number; totalRevenue: number; }
export interface CartAbandonment {
  usersWithActiveCart: number; usersWhoPurchased: number; abandonedCarts: number;
  abandonmentRate: number; abandonedValue: number;
}
export interface CouponRow { code: string; timesUsed: number; discountGiven: number; }
export interface CouponPerformance {
  couponsUsedOrders: number; totalDiscountGiven: number; revenueWithCoupons: number; topCoupons: CouponRow[];
}
export interface NewVsReturning { newCustomers: number; returningCustomers: number; repeatRate: number; }
export interface DayCount { date: string; label: string; count: number; }
export interface SignupSeries { points: DayCount[]; }
export interface ProductRefRow { productId: number; name: string; }
export interface DeadInventory { totalActiveProducts: number; productsWithNoSales: number; sample: ProductRefRow[]; }
export interface TestimonialsSummary { total: number; active: number; averageRating: number; ratingDistribution: CountRow[]; }
export interface RevenueByType { total: number; types: CountAmountRow[]; }
export interface HeatRow { day: string; total: number; hours: number[]; }
export interface SalesHeatmap { days: HeatRow[]; }

export const analyticsApi = {
  getSummary: () => fetchApi<AnalyticsSummary>('/api/admin/analytics/summary'),
  getRevenue: (days = 8) =>
    fetchApi<{ points: RevenuePoint[] }>(`/api/admin/analytics/revenue?days=${days}`),
  getMonthlyTarget: () => fetchApi<MonthlyTarget>('/api/admin/analytics/monthly-target'),
  getTopCategories: () => fetchApi<TopCategories>('/api/admin/analytics/top-categories'),
  getActiveUsers: () => fetchApi<ActiveUsers>('/api/admin/analytics/active-users'),
  getConversion: (days = 7) =>
    fetchApi<Conversion>(`/api/admin/analytics/conversion?days=${days}`),
  getTrafficSources: () => fetchApi<TrafficSources>('/api/admin/analytics/traffic-sources'),
  // extra widgets
  getOrderStatusBreakdown: () => fetchApi<OrderStatusBreakdown>('/api/admin/analytics/order-status-breakdown'),
  getPaymentBreakdown: () => fetchApi<PaymentBreakdown>('/api/admin/analytics/payment-breakdown'),
  getTopProducts: (limit = 10) => fetchApi<TopProducts>(`/api/admin/analytics/top-products?limit=${limit}`),
  getAov: () => fetchApi<AovDto>('/api/admin/analytics/aov'),
  getCartAbandonment: () => fetchApi<CartAbandonment>('/api/admin/analytics/cart-abandonment'),
  getCouponPerformance: () => fetchApi<CouponPerformance>('/api/admin/analytics/coupon-performance'),
  getNewVsReturning: () => fetchApi<NewVsReturning>('/api/admin/analytics/new-vs-returning'),
  getSignups: (days = 30) => fetchApi<SignupSeries>(`/api/admin/analytics/signups?days=${days}`),
  getDeadInventory: () => fetchApi<DeadInventory>('/api/admin/analytics/dead-inventory'),
  getTestimonialsSummary: () => fetchApi<TestimonialsSummary>('/api/admin/analytics/testimonials-summary'),
  getRevenueByType: () => fetchApi<RevenueByType>('/api/admin/analytics/revenue-by-type'),
  getSalesHeatmap: () => fetchApi<SalesHeatmap>('/api/admin/analytics/sales-heatmap'),
};

// Public visit tracking (no auth). Call once per hour per visitor to avoid double count.
const VISITOR_ID_KEY = 'quout_visitor_id';
const LAST_VISIT_HOUR_KEY = 'quout_last_visit_hour';

export function getOrCreateVisitorId(): string {
  if (typeof window === 'undefined') return '';
  let id = localStorage.getItem(VISITOR_ID_KEY);
  if (!id) {
    id = crypto.randomUUID?.() ?? `v_${Date.now()}_${Math.random().toString(36).slice(2, 11)}`;
    localStorage.setItem(VISITOR_ID_KEY, id);
  }
  return id;
}

export function shouldRecordVisitThisHour(): boolean {
  if (typeof window === 'undefined') return false;
  const hourKey = new Date().toISOString().slice(0, 13); // "2025-01-30T14"
  const last = localStorage.getItem(LAST_VISIT_HOUR_KEY);
  if (last === hourKey) return false;
  localStorage.setItem(LAST_VISIT_HOUR_KEY, hourKey);
  return true;
}

export async function recordVisit(): Promise<void> {
  if (typeof window === 'undefined') return;
  if (!shouldRecordVisitThisHour()) return;
  const visitorId = getOrCreateVisitorId();
  if (!visitorId) return;
  try {
    await fetch(`${API_BASE_URL}/api/visit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ visitorId }),
    });
  } catch {
    // ignore; don't block app
  }
}

// Live presence ("who is on the site right now"). Own server only. Admins and opted-out browsers are never counted.
export const IGNORE_VISITS_KEY = 'sara_ignore_visits';

export function isVisitTrackingIgnored(): boolean {
  try {
    return localStorage.getItem(IGNORE_VISITS_KEY) === '1' || !!localStorage.getItem('adminToken');
  } catch {
    return false;
  }
}

/** Heartbeat while a page is open (leaving=true sends a beacon so the visitor disappears at once). */
export function sendVisitPing(path: string, leaving = false): void {
  if (typeof window === 'undefined' || isVisitTrackingIgnored()) return;
  const id = getOrCreateVisitorId();
  if (!id) return;
  const body = JSON.stringify({ v: id, p: path, l: leaving });
  const url = `${API_BASE_URL}/api/visit/ping`;
  try {
    // text/plain keeps it a "simple" request: no CORS preflight, works with sendBeacon
    if (leaving && navigator.sendBeacon) {
      navigator.sendBeacon(url, new Blob([body], { type: 'text/plain' }));
      return;
    }
    fetch(url, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body, keepalive: true }).catch(() => {});
  } catch {
    // never block the app
  }
}

// ===============================
// Admin Management API
// ===============================
export const adminManagementApi = {
  getAll: () => fetchApi<any[]>('/api/admin/admins'),
  getById: (id: number) => fetchApi<any>(`/api/admin/admins/${id}`),
  create: (data: any) => fetchApi<any>('/api/admin/admins', { method: 'POST', body: JSON.stringify(data) }),
  update: (id: number, data: any) => fetchApi<any>(`/api/admin/admins/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  updateStatus: (id: number, status: string) => 
    fetchApi<any>(`/api/admin/admins/${id}/status`, { method: 'PUT', body: JSON.stringify({ status }) }),
  delete: (id: number) => fetchApi<void>(`/api/admin/admins/${id}`, { method: 'DELETE' }),
  sendInvite: (email: string, readOnly = false, roleId: number | null = null) =>
    fetchApi<any>('/api/admin/admins/invite', {
      method: 'POST',
      body: JSON.stringify({ email, readOnly, roleId }),
    }),
  getInviteByToken: (token: string) => 
    fetchApi<any>(`/api/admin/admins/invite/${token}`),
  acceptInvite: (data: { token: string; name: string; password: string; confirmPassword: string }) =>
    fetchApi<any>('/api/admin/admins/invite/accept', { method: 'POST', body: JSON.stringify(data) }),
};

// ===============================
// Admin permissions (read-only catalog) + roles
// ===============================
export type AdminPermissionDto = {
  id: number;
  code: string;
  name: string;
  description?: string;
  module: string;
  feature: string;
  sortOrder: number;
  active: boolean;
};

export type AdminRoleSummaryDto = {
  id: number;
  name: string;
  description?: string;
  active: boolean;
};

export type AdminRoleDto = {
  id: number;
  name: string;
  description?: string;
  active: boolean;
  createdBy?: string;
  /** Prebuilt: store_ops | portal_sales | readonly_support */
  templateKey?: string | null;
  createdAt?: string;
  updatedAt?: string;
  permissionCount: number;
  permissionIds: number[];
  permissions?: AdminPermissionDto[];
  assignedAdminCount: number;
};

export type AdminRbacAuditDto = {
  id: number;
  action: string;
  actorEmail?: string | null;
  targetAdminId?: number | null;
  targetAdminEmail?: string | null;
  roleId?: number | null;
  roleName?: string | null;
  details?: string | null;
  createdAt?: string;
};

export const adminPermissionsApi = {
  list: (params?: { module?: string; feature?: string }) => {
    const q = new URLSearchParams();
    if (params?.module) q.set('module', params.module);
    if (params?.feature) q.set('feature', params.feature);
    const qs = q.toString();
    return fetchApi<AdminPermissionDto[]>(`/api/admin/permissions${qs ? `?${qs}` : ''}`);
  },
  getById: (id: number) => fetchApi<AdminPermissionDto>(`/api/admin/permissions/${id}`),
  getByCode: (code: string) => fetchApi<AdminPermissionDto>(`/api/admin/permissions/by-code/${encodeURIComponent(code)}`),
};

export const adminRolesApi = {
  list: () => fetchApi<AdminRoleDto[]>('/api/admin/roles'),
  get: (id: number) => fetchApi<AdminRoleDto>(`/api/admin/roles/${id}`),
  create: (data: { name: string; description?: string; active?: boolean; permissionIds: number[] }) =>
    fetchApi<AdminRoleDto>('/api/admin/roles', { method: 'POST', body: JSON.stringify(data) }),
  update: (id: number, data: { name?: string; description?: string; active?: boolean; permissionIds?: number[] }) =>
    fetchApi<AdminRoleDto>(`/api/admin/roles/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  delete: (id: number) => fetchApi<void>(`/api/admin/roles/${id}`, { method: 'DELETE' }),
  /** Current admin's role + permissions (for FE gating). Main admin → role null. */
  mine: () =>
    fetchApi<{ adminId: number; mainAdmin: boolean; role: AdminRoleDto | null }>('/api/admin/roles/mine'),
  getAssignment: (adminId: number) =>
    fetchApi<{ role: AdminRoleSummaryDto | null }>(`/api/admin/roles/assignments/${adminId}`),
  /** Assign exactly one role; pass null to clear. */
  setAssignment: (adminId: number, roleId: number | null) =>
    fetchApi<{ role: AdminRoleSummaryDto | null }>(`/api/admin/roles/assignments/${adminId}`, {
      method: 'PUT',
      body: JSON.stringify({ roleId }),
    }),
  effectivePermissions: (adminId: number) =>
    fetchApi<{
      adminId: number;
      mainAdmin: boolean;
      role: AdminRoleSummaryDto | null;
      permissionCodes: string[];
    }>(`/api/admin/roles/effective-permissions/${adminId}`),
  /** Role / assignment change trail (main admin). */
  audit: (limit = 50) =>
    fetchApi<AdminRbacAuditDto[]>(`/api/admin/roles/audit?limit=${limit}`),
  /** Admins with no role yet (main admin reminder). */
  waitingForRole: () =>
    fetchApi<{
      count: number;
      admins: Array<{ id: number; name?: string; email?: string; username?: string }>;
    }>('/api/admin/roles/waiting-for-role'),
};

// ===============================
// Admin presence (online/offline) API
// ===============================
export const presenceApi = {
  /** Snapshot of currently-online admin ids (seeds initial render; live updates via STOMP). */
  getOnline: () => fetchApi<{ onlineAdminIds: number[] }>('/api/admin/presence'),
  /** The current admin's own effective online status. */
  getMyStatus: () => fetchApi<{ adminId: number; online: boolean }>('/api/admin/presence/me'),
  /** Set the current admin's manual online/offline intent. */
  setMyStatus: (online: boolean) =>
    fetchApi<{ adminId: number; online: boolean }>('/api/admin/presence/me', {
      method: 'PUT',
      body: JSON.stringify({ online }),
    }),
  /** Keep-alive so the safety-net sweep doesn't drop a still-open admin. */
  heartbeat: () => fetchApi<void>('/api/admin/presence/heartbeat', { method: 'POST' }),
};

// ===============================
// User API
// ===============================
export const userApi = {
  getProfile: () => fetchApi<any>('/api/user/profile'),
  updateProfile: (data: any) => fetchApi<any>('/api/user/profile', { method: 'PUT', body: JSON.stringify(data) }),
  
  // Addresses
  getAddresses: () => fetchApi<any[]>('/api/user/addresses'),
  getAddressById: (id: number) => fetchApi<any>(`/api/user/addresses/${id}`),
  createAddress: (data: any) => fetchApi<any>('/api/user/addresses', { method: 'POST', body: JSON.stringify(data) }),
  updateAddress: (id: number, data: any) => fetchApi<any>(`/api/user/addresses/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteAddress: (id: number) => fetchApi<void>(`/api/user/addresses/${id}`, { method: 'DELETE' }),
  setDefaultAddress: (id: number) => fetchApi<any>(`/api/user/addresses/${id}/default`, { method: 'PUT' }),
};

// ===============================
// Auth API
// ===============================
export const authApi = {
  requestOtp: (email: string, phoneNumber: string) => 
    fetchApi<any>('/api/auth/otp/request', { method: 'POST', body: JSON.stringify({ email, phoneNumber }) }),
  requestLoginOtpByEmail: (email: string) =>
    fetchApi<any>('/api/auth/login/otp/request/email', { method: 'POST', body: JSON.stringify({ email }) }),
  lookupUsersByPhone: (phoneNumber: string) =>
    fetchApi<Array<{ email: string; maskedEmail: string }>>('/api/auth/login/phone/lookup', {
      method: 'POST',
      body: JSON.stringify({ phoneNumber }),
    }),
  verifyOtp: (email: string, otp: string) => 
    fetchApi<any>('/api/auth/otp/verify', { method: 'POST', body: JSON.stringify({ email, otp }) }),
  getGoogleLoginUrl: () => `${API_BASE_URL}/oauth2/authorization/google`,
};

// ===============================
// Mockup API
// ===============================
const MOCKUP_AI_URL =
  import.meta.env.VITE_MOCKUP_AI_URL ?? 'https://mockupai-six.vercel.app';

async function fetchTemplateFile(templateUrl: string, fileName: string): Promise<File> {
  const response = await fetch(templateUrl);
  if (!response.ok) {
    throw new Error('Failed to load mockup template.');
  }
  const blob = await response.blob();
  return new File([blob], fileName, { type: blob.type || 'image/png' });
}

export interface GenerateMockupParams {
  designFile: File;
  templateUrl: string;
  templateFileName: string;
  fabricType: string;
  companyName?: string;
  brandingMode?: 'name' | 'logo' | 'both';
}

export interface GenerateMockupResult {
  imageUrl: string;
  width: number;
  height: number;
  fabricType: string;
}

export const mockupApi = {
  /**
   * Generate a single AI mockup via mockupai-six.vercel.app
   */
  generateMockup: async (params: GenerateMockupParams): Promise<GenerateMockupResult> => {
    const templateFile = await fetchTemplateFile(params.templateUrl, params.templateFileName);

    const formData = new FormData();
    formData.append('designImage', params.designFile);
    formData.append('mockupTemplate', templateFile);
    formData.append('fabricType', params.fabricType);
    formData.append('companyName', params.companyName ?? 'Studio Sara');
    formData.append('brandingMode', params.brandingMode ?? 'name');
    formData.append('responseFormat', 'json');

    const response = await fetch(`${MOCKUP_AI_URL}/api/mockup`, {
      method: 'POST',
      body: formData,
    });

    if (!response.ok) {
      let message = `Mockup API failed (${response.status}).`;
      const contentType = response.headers.get('content-type') ?? '';
      try {
        if (contentType.includes('application/json')) {
          const err = await response.json();
          message = err.error || message;
        } else {
          const text = await response.text();
          if (text.includes('server error') || text.includes('__next_error__')) {
            message = 'Mockup server is down. Redeploy mockupai-six.vercel.app and check OPENAI_API_KEY.';
          } else if (text) {
            message = text.slice(0, 200);
          }
        }
      } catch {
        // keep default message
      }
      throw new Error(message);
    }

    const data = await response.json();
    if (!data.success || !data.image) {
      throw new Error(data.error || 'No mockup image returned.');
    }

    return {
      imageUrl: data.image,
      width: data.width,
      height: data.height,
      fabricType: data.fabricType,
    };
  },

  /**
   * Generate mockups for all templates using uploaded design
   * @param file - Design image file
   * @returns Array of generated mockup URLs
   */
  generateAllMockups: async (file: File): Promise<Array<{ url: string; template: string; width: number; height: number }>> => {
    const formData = new FormData();
    formData.append('design', file);
    
    const MOCKUP_API_URL = import.meta.env.VITE_MOCKUP_API_URL ?? 'https://mock-api.studiosara.cloud';
    
    console.log('[Mockup API] Generating mockups for design:', file.name);
    
    const response = await fetch(`${MOCKUP_API_URL}/api/mockup/generate-all`, {
      method: 'POST',
      body: formData,
    });
    
    if (!response.ok) {
      const error = await response.text();
      console.error('[Mockup API] Error:', error);
      throw new Error(error || 'Failed to generate mockups');
    }
    
    const data = await response.json();
    console.log('[Mockup API] Success:', data);
    
    if (!data.success || !data.results || data.results.length === 0) {
      throw new Error('No mockups generated. Please ensure mockup templates are available.');
    }
    
    return data.results;
  },
};

// Submit testimonial via link
export const submitTestimonial = (linkId: string, data: any) => 
  fetchApi<any>(`/api/testimonials/submit/${linkId}`, { method: 'POST', body: JSON.stringify(data) });

// Email subscription
export const subscribeEmail = (email: string) => 
  fetchApi<{ message: string }>(`/api/subscribe`, { method: 'POST', body: JSON.stringify({ email }) });

// Marketing consent: the checkbox on forms, and the unsubscribe link in emails
export const marketingApi = {
  recordConsent: (data: { email?: string; phone?: string; name?: string; source: string }) =>
    fetchApi<{ subscribed: boolean }>('/api/marketing/consent', { method: 'POST', body: JSON.stringify(data) }),
  previewUnsubscribe: (token: string) =>
    fetchApi<{ email: string }>(`/api/marketing/unsubscribe?t=${encodeURIComponent(token)}`),
  unsubscribe: (token: string) =>
    fetchApi<{ unsubscribed: boolean; email: string }>('/api/marketing/unsubscribe', { method: 'POST', body: JSON.stringify({ token }) }),
};

// Polish with AI: fixes grammar and arranges text into points, in the language it was written in
export const polishApi = {
  polish: (text: string, context?: string) =>
    fetchApi<{ text: string; changed: boolean }>('/api/polish', { method: 'POST', body: JSON.stringify({ text, context }) }),
  introSeen: () => fetchApi<{ seen: boolean }>('/api/polish/intro'),
  introDone: () => fetchApi<{ seen: boolean }>('/api/polish/intro', { method: 'POST' }),
};

// Get Instagram thumbnail
export const getInstagramThumbnail = (url: string) => 
  fetchApi<{ thumbnailUrl: string }>(`/api/instagram/thumbnail`, { method: 'POST', body: JSON.stringify({ url }) });

// ===============================
// Currency API
// ===============================
export const currencyApi = {
  getRates: () => fetchApi<{ currencies: any[]; rates: Record<string, number> }>('/api/currency/rates'),
  getMultipliers: () => fetchApi<{ multipliers: Record<string, number> }>('/api/currency/multipliers'),
  convert: (amount: number, from: string, to: string) => 
    fetchApi<{ amount: number; converted: number; from: string; to: string }>(
      `/api/currency/convert?amount=${amount}&from=${from}&to=${to}`
    ),
};

// ===============================
// Payment API
// ===============================
export const paymentApi = {
  getMethods: (country: string, currency?: string) => {
    const params = new URLSearchParams({ country });
    if (currency != null && currency.trim() !== '') params.set('currency', currency.trim());
    return fetchApi<{ country: string; gateways: string[]; methods: Record<string, string[]> }>(`/api/payment/methods?${params.toString()}`);
  },
  createOrder: (data: any) => fetchApi<any>('/api/payment/create-order', { method: 'POST', body: JSON.stringify(data) }),
  payRemaining: (orderId: number, paymentGateway?: string) =>
    fetchApi<any>('/api/payment/pay-remaining', {
      method: 'POST',
      body: JSON.stringify(paymentGateway ? { orderId, paymentGateway } : { orderId }),
    }),
  verify: (data: any) => fetchApi<any>('/api/payment/verify', { method: 'POST', body: JSON.stringify(data) }),
  recordPaymentFailed: (orderNumber: string, gateway: string) =>
    fetchApi<{ success: boolean }>('/api/payment/record-failed', { method: 'POST', body: JSON.stringify({ orderNumber, gateway }) }),
};

// ===============================
// Payment Links (Studio Sara pay page)
// ===============================
export type PaymentLinkMode = 'OPEN' | 'FIXED' | 'CLIENT' | 'QUOTE';

export interface PaymentLinkItem {
  id: string;
  description: string;
  qty: number;
  rate: number;
}

export interface PaymentLinkDto {
  id: number;
  code: string;
  mode: PaymentLinkMode;
  title?: string;
  amount?: number;
  currency: string;
  clientEmail?: string;
  clientName?: string;
  clientPhone?: string;
  quoteReference?: string;
  projectCode?: string;
  note?: string;
  itemsJson?: string;
  active: boolean;
  createdAt?: string;
}

export interface PaymentLinkPaymentDto {
  id: number;
  linkCode?: string;
  quoteReference?: string;
  invoiceReference?: string;
  projectCode?: string;
  amount: number;
  currency: string;
  gateway?: string;
  status: 'PENDING' | 'PAID' | 'FAILED';
  payerEmail?: string;
  payerName?: string;
  payerPhone?: string;
  paidAt?: string;
  createdAt?: string;
}

export interface PayLineItem { description: string; qty: number; rate: number; amount: number; }
export interface PayContact { name?: string; email?: string; phone?: string; address?: string; gstin?: string; }

export interface ResolvedPayTarget {
  code?: string;
  mode: PaymentLinkMode;
  title?: string;
  amount?: number;
  currency?: string;
  amountEditable?: boolean;
  clientEmail?: string;
  clientName?: string;
  clientPhone?: string;
  clientAddress?: string;
  itemsJson?: string;
  projectCode?: string;
  /** The linked project's CURRENT live quotation — reference only, never the amount charged. */
  liveQuote?: {
    reference: string;
    title?: string;
    total?: number;
    currency?: string;
    pdfUrl?: string;
    items?: PayLineItem[];
    subtotal?: number;
    discount?: number;
    gstPercent?: number;
    gstAmount?: number;
  };
  quoteReference?: string;
  quoteTitle?: string;
  companyName?: string;
  companyGstin?: string;
  note?: string;
  date?: string;
  validityDays?: number;
  items?: PayLineItem[];
  subtotal?: number;
  discount?: number;
  gstPercent?: number;
  gstAmount?: number;
  contact?: PayContact;
  alreadyPaid?: boolean;
  invoiceReference?: string;
  paidAt?: string;
  transactionId?: string;
  pdfUrl?: string;
}

// ===============================
// Manufacturing Projects API (Admin)
// ===============================
export interface MessageReactionSummaryDto {
  emoji: string;
  count: number;
  readerNames?: string[];
  reactedByMe: boolean;
}

export interface ProjectMessageDto {
  id: number;
  projectId: number;
  designId?: number | null;
  parentMessageId?: number | null;
  replyCount?: number;
  authorType: 'ADMIN' | 'CLIENT' | 'SYSTEM' | 'AI';
  authorName?: string;
  body?: string;
  attachmentUrl?: string;
  attachmentUrls?: string[];
  announcementCategory?: string;
  aiGenerated?: boolean;
  createdAt?: string;
  reactions?: MessageReactionSummaryDto[];
}

/**
 * Defensive chronological sort for a message feed. The backend orders by `createdAt` with an
 * `id` tiebreaker (see ProjectMessageRepository/CustomerMessageRepository), but a feed array is
 * also built/merged client-side — an optimistic row appended in `onMutate`, a query cache update
 * spliced in ahead of the next refetch — and those merges were plain array concatenation with no
 * re-sort. A burst of rapid-fire messages could then render out of order, most visibly after a
 * reload if the concatenation order didn't match actual send order. Sort by `createdAt` first,
 * then by `id` as a tiebreaker (an optimistic row's negative placeholder id sorts before any real
 * id it might tie with on timestamp, which is fine — it's always the newest thing in the list and
 * its `createdAt` is already the freshest timestamp present).
 */
import { parseServerDate } from './serverTime';

export function sortMessagesByTime<T extends { id: number; createdAt?: string }>(messages: T[]): T[] {
  return [...messages].sort((a, b) => {
    const ta = parseServerDate(a.createdAt)?.getTime() ?? 0;
    const tb = parseServerDate(b.createdAt)?.getTime() ?? 0;
    if (ta !== tb) return ta - tb;
    return a.id - b.id;
  });
}

export interface ProjectThreadSummaryDto {
  messageId: number;
  designId?: number | null;
  designName: string;
  rootAuthorName?: string;
  rootAuthorType: string;
  snippet: string;
  replyCount: number;
  lastReplyBy?: string;
  lastReplyAuthorType?: string;
  lastReplyAt?: string;
  createdAt?: string;
  unread: boolean;
}

export type WorkspaceView = 'channels' | 'threads' | 'quotation' | 'brief' | 'invoices' | 'files';

export interface GlobalNotificationPreferenceDto {
  eventKey: string;
  label: string;
  description: string;
  enabled: boolean;
}

export interface ProjectDesignDto {
  id: number;
  projectId: number;
  name: string;
  imageUrl?: string | null;
  description?: string | null;
  sortOrder?: number;
  system?: boolean;
  general?: boolean;
  stage?: string;
  createdAt?: string;
  unreadCount?: number;
  /** Private WhatsApp-style label — only ever populated on the side that owns it: admins
   *  see adminTag, clients see clientTag, never both on the same response. */
  adminTag?: string | null;
  clientTag?: string | null;
}

export interface ManufacturingProjectDto {
  id: number;
  code: string;
  inquiryReference: string;
  inquiryId: number;
  title?: string;
  brand?: string;
  clientName?: string;
  clientEmail?: string;
  source?: string; // INQUIRY_FORM | CUSTOM_DESIGN
  currentStage: string;
  currentStatus: string;
  progressPercent: number;
  designCount: number;
  valueDisplay?: string;
  createdAt?: string;
  updatedAt?: string;
  assignedAgentName?: string;
  assignedAgentEmail?: string;
  assignedAgents?: { adminId: number; name: string; email: string }[];
  /** Private WhatsApp-style label — only ever populated on the side that owns it. */
  adminTag?: string | null;
  clientTag?: string | null;
}

export interface ManufacturingProjectDetailDto extends ManufacturingProjectDto {
  clientPhone?: string;
  accountEmail?: string;
  /** Original inquiry-form answers (what the client filled). Served by both the
   *  admin and client project endpoints, so no admin-only call is needed. */
  briefValues?: Record<string, unknown> | null;
  designs: ProjectDesignDto[];
  messages: ProjectMessageDto[];
  quotes: {
    id: number;
    reference: string;
    title?: string;
    total?: number;
    currency?: string;
    status: string;
  }[];
  invoices: ManufacturingInvoiceDto[];
}

export const projectApi = {
  list: (opts?: { search?: string; stage?: string }) => {
    const p = new URLSearchParams();
    if (opts?.search) p.set('search', opts.search);
    if (opts?.stage) p.set('stage', opts.stage);
    const q = p.toString();
    return fetchApi<ManufacturingProjectDto[]>(`/api/admin/manufacturing/projects${q ? `?${q}` : ''}`);
  },
  listPortalAdmins: () =>
    fetchApi<{ adminId: number; name: string; email: string }[]>('/api/admin/manufacturing/projects/portal-admins'),
  searchForTag: (q: string, customerEmail: string) =>
    fetchApi<ProjectTagSuggestionDto[]>(
      `/api/admin/manufacturing/projects/search?q=${encodeURIComponent(q)}&customerEmail=${encodeURIComponent(customerEmail)}`,
    ),
  searchDesignsForTag: (q: string, customerEmail: string) =>
    fetchApi<DesignTagSuggestionDto[]>(
      `/api/admin/manufacturing/projects/designs/search?q=${encodeURIComponent(q)}&customerEmail=${encodeURIComponent(customerEmail)}`,
    ),
  searchInvoicesForTag: (q: string, customerEmail: string) =>
    fetchApi<InvoiceTagSuggestionDto[]>(
      `/api/admin/manufacturing/projects/invoices/search?q=${encodeURIComponent(q)}&customerEmail=${encodeURIComponent(customerEmail)}`,
    ),
  searchQuotesForTag: (q: string, customerEmail: string) =>
    fetchApi<QuoteTagSuggestionDto[]>(
      `/api/admin/manufacturing/projects/quotes/search?q=${encodeURIComponent(q)}&customerEmail=${encodeURIComponent(customerEmail)}`,
    ),
  /** Private WhatsApp-style label — shared across all admins, invisible to the client.
   *  Pass an empty/blank tag to clear it. */
  setTag: (code: string, tag: string) =>
    fetchApi<{ ok: boolean }>(`/api/admin/manufacturing/projects/${encodeURIComponent(code)}/tag`, {
      method: 'PATCH',
      body: JSON.stringify({ tag }),
    }),
  setDesignTag: (code: string, designId: number, tag: string) =>
    fetchApi<{ ok: boolean }>(`/api/admin/manufacturing/projects/${encodeURIComponent(code)}/designs/${designId}/tag`, {
      method: 'PATCH',
      body: JSON.stringify({ tag }),
    }),
  setCustomerTag: (customerEmail: string, tag: string) =>
    fetchApi<{ ok: boolean }>(`/api/admin/manufacturing/projects/customer-tag/${encodeURIComponent(customerEmail)}`, {
      method: 'PATCH',
      body: JSON.stringify({ tag }),
    }),
  getCustomerTags: (customerEmails: string[]) =>
    fetchApi<Record<string, string>>(
      `/api/admin/manufacturing/projects/customer-tags?emails=${encodeURIComponent(customerEmails.join(','))}`,
    ),
  getByCode: (code: string, designId?: number, opts?: { includeMessages?: boolean; includeFinancials?: boolean }) => {
    const p = new URLSearchParams();
    if (designId != null) p.set('designId', String(designId));
    if (opts?.includeMessages === false) p.set('includeMessages', 'false');
    if (opts?.includeFinancials === false) p.set('includeFinancials', 'false');
    const q = p.toString();
    return fetchApi<ManufacturingProjectDetailDto>(
      `/api/admin/manufacturing/projects/${encodeURIComponent(code)}${q ? `?${q}` : ''}`,
    );
  },
  getChannelMessages: (code: string, designId?: number) => {
    const q = designId != null ? `?designId=${designId}` : '';
    return fetchApi<ProjectMessageDto[]>(
      `/api/admin/manufacturing/projects/${encodeURIComponent(code)}/messages${q}`,
    );
  },
  searchMessages: (code: string, q: string) =>
    fetchApi<ProjectMessageDto[]>(
      `/api/admin/manufacturing/projects/${encodeURIComponent(code)}/messages/search?q=${encodeURIComponent(q)}`,
    ),
  getMessage: (code: string, messageId: number) =>
    fetchApi<ProjectMessageDto>(`/api/admin/manufacturing/projects/${encodeURIComponent(code)}/messages/${messageId}`),
  listAttachments: (code: string) =>
    fetchApi<ProjectMessageDto[]>(`/api/admin/manufacturing/projects/${encodeURIComponent(code)}/attachments`),
  /** REQ-1 — "File Links" folder under Resources: links to files already on a shared drive. */
  listResourceLinks: (code: string) =>
    fetchApi<ProjectResourceLinkDto[]>(`/api/admin/manufacturing/projects/${encodeURIComponent(code)}/resource-links`),
  addResourceLink: (code: string, label: string, url: string) =>
    fetchApi<ProjectResourceLinkDto>(`/api/admin/manufacturing/projects/${encodeURIComponent(code)}/resource-links`, {
      method: 'POST',
      body: JSON.stringify({ label, url }),
    }),
  deleteResourceLink: (code: string, linkId: number) =>
    fetchApi<{ ok: boolean }>(`/api/admin/manufacturing/projects/${encodeURIComponent(code)}/resource-links/${linkId}`, {
      method: 'DELETE',
    }),
  /** REQ-2 — tech packs linked to this project's Resources "Tech Packs" pane. */
  listTechPacks: (code: string) =>
    fetchApi<ProjectTechPackSummary[]>(`/api/admin/manufacturing/projects/${encodeURIComponent(code)}/tech-packs`),
  getFinancialOverview: (code: string) =>
    fetchApi<FinancialOverviewDto>(
      `/api/admin/manufacturing/projects/${encodeURIComponent(code)}/financial-overview`,
    ),
  getQuote: (code: string, quoteId: number) =>
    fetchApi<ManufacturingQuoteDto>(
      `/api/admin/manufacturing/projects/${encodeURIComponent(code)}/quotes/${quoteId}`,
    ),
  renameDesign: (code: string, designId: number, name: string, imageUrl?: string) =>
    fetchApi<ProjectDesignDto>(
      `/api/admin/manufacturing/projects/${encodeURIComponent(code)}/designs/${designId}`,
      { method: 'PATCH', body: JSON.stringify({ name, ...(imageUrl != null ? { imageUrl } : {}) }) },
    ),
  updateDesignStage: (code: string, designId: number, stage: string) =>
    fetchApi<ProjectDesignDto>(
      `/api/admin/manufacturing/projects/${encodeURIComponent(code)}/designs/${designId}/stage`,
      { method: 'PATCH', body: JSON.stringify({ stage }) },
    ),
  renameProject: (code: string, title: string) =>
    fetchApi<ManufacturingProjectDto>(
      `/api/admin/manufacturing/projects/${encodeURIComponent(code)}`,
      { method: 'PATCH', body: JSON.stringify({ title }) },
    ),
  deleteProject: (code: string) =>
    fetchApi<{ ok: boolean }>(`/api/admin/manufacturing/projects/${encodeURIComponent(code)}`, {
      method: 'DELETE',
    }),
  createDesign: (code: string, name: string, imageUrl?: string, description?: string) =>
    fetchApi<ProjectDesignDto>(`/api/admin/manufacturing/projects/${encodeURIComponent(code)}/designs`, {
      method: 'POST',
      body: JSON.stringify({ name, imageUrl, description }),
    }),
  deleteDesign: (code: string, designId: number) =>
    fetchApi<{ ok: boolean }>(`/api/admin/manufacturing/projects/${encodeURIComponent(code)}/designs/${designId}`, {
      method: 'DELETE',
    }),
  updateStage: (code: string, stage: string, status: string, note?: string) =>
    fetchApi<ManufacturingProjectDetailDto>(`/api/admin/manufacturing/projects/${encodeURIComponent(code)}/stage`, {
      method: 'PATCH',
      body: JSON.stringify({ stage, status, note }),
    }),
  updateProgress: (code: string, progressPercent: number) =>
    fetchApi<ManufacturingProjectDetailDto>(`/api/admin/manufacturing/projects/${encodeURIComponent(code)}/progress`, {
      method: 'PATCH',
      body: JSON.stringify({ progressPercent }),
    }),
  postMessage: (
    code: string,
    body: string,
    opts?: { attachmentUrls?: string[]; authorName?: string; designId?: number; parentMessageId?: number; announcementCategory?: string },
  ) =>
    fetchApi<ProjectMessageDto>(`/api/admin/manufacturing/projects/${encodeURIComponent(code)}/messages`, {
      method: 'POST',
      body: JSON.stringify({
        body,
        ...(opts?.attachmentUrls != null ? { attachmentUrls: opts.attachmentUrls } : {}),
        ...(opts?.authorName != null ? { authorName: opts.authorName } : {}),
        ...(opts?.designId != null ? { designId: opts.designId } : {}),
        ...(opts?.parentMessageId != null ? { parentMessageId: opts.parentMessageId } : {}),
        ...(opts?.announcementCategory != null ? { announcementCategory: opts.announcementCategory } : {}),
      }),
    }),
  deleteMessage: (code: string, messageId: number) =>
    fetchApi<{ ok: boolean }>(`/api/admin/manufacturing/projects/${encodeURIComponent(code)}/messages/${messageId}`, {
      method: 'DELETE',
    }),
  toggleReaction: (code: string, messageId: number, emoji: string) =>
    fetchApi<{ ok: boolean }>(`/api/admin/manufacturing/projects/${encodeURIComponent(code)}/messages/${messageId}/reaction`, {
      method: 'PUT',
      body: JSON.stringify({ emoji }),
    }),
  /** Manufacturing Admin AI auto-reply status/controls for one design channel (omit designId
   *  for the project's own General/system-adjacent channel). Default is active — no admin has
   *  taken over yet. */
  aiStatus: (code: string, designId?: number) =>
    fetchApi<{ aiActive: boolean }>(
      `/api/admin/manufacturing/projects/${encodeURIComponent(code)}/ai-status${designId != null ? `?designId=${designId}` : ''}`,
    ),
  stopAi: (code: string, designId?: number) =>
    fetchApi<{ ok: boolean }>(
      `/api/admin/manufacturing/projects/${encodeURIComponent(code)}/ai-stop${designId != null ? `?designId=${designId}` : ''}`,
      { method: 'POST' },
    ),
  resumeAi: (code: string, designId?: number) =>
    fetchApi<{ ok: boolean }>(
      `/api/admin/manufacturing/projects/${encodeURIComponent(code)}/ai-resume${designId != null ? `?designId=${designId}` : ''}`,
      { method: 'POST' },
    ),
  requestPayment: (code: string, amount: number, opts?: { currency?: string; label?: string; description?: string }) =>
    fetchApi<ProjectMessageDto>(`/api/admin/manufacturing/projects/${encodeURIComponent(code)}/request-payment`, {
      method: 'POST',
      body: JSON.stringify({ amount, currency: opts?.currency || 'INR', label: opts?.label, description: opts?.description }),
    }),
  listThreads: (code: string) =>
    fetchApi<ProjectThreadSummaryDto[]>(`/api/admin/manufacturing/projects/${encodeURIComponent(code)}/threads`),
  markThreadRead: (code: string, messageId: number) =>
    fetchApi<{ ok: boolean }>(`/api/admin/manufacturing/projects/${encodeURIComponent(code)}/threads/${messageId}/read`, {
      method: 'POST',
    }),
  listAiHandovers: (code: string) =>
    fetchApi<ProjectAiHandoverDto[]>(`/api/admin/manufacturing/projects/${encodeURIComponent(code)}/ai-handovers`),
  claimAiHandover: (code: string, id: number) =>
    fetchApi<ProjectAiHandoverDto>(
      `/api/admin/manufacturing/projects/${encodeURIComponent(code)}/ai-handovers/${id}/claim`,
      { method: 'POST' },
    ),
  closeAiHandover: (code: string, id: number) =>
    fetchApi<{ ok: boolean; id: number; status: string }>(
      `/api/admin/manufacturing/projects/${encodeURIComponent(code)}/ai-handovers/${id}/close`,
      { method: 'POST' },
    ),
  /** "Your Tasks" — every open handover/admin-request currently assigned to the logged-in
   *  admin, across every project and General Chat. Not scoped to one project's code. */
  myTasks: () => fetchApi<ProjectAiHandoverDto[]>('/api/admin/manufacturing/projects/tasks'),
  /** Requests nobody was available for at creation time — for the super-admin to hand-assign
   *  once someone comes online. */
  pendingHandoverRequests: () =>
    fetchApi<ProjectAiHandoverDto[]>('/api/admin/manufacturing/projects/handover-requests/pending'),
  assignHandoverRequest: (id: number, adminId: number) =>
    fetchApi<ProjectAiHandoverDto>(`/api/admin/manufacturing/projects/handover-requests/${id}/assign`, {
      method: 'POST',
      body: JSON.stringify({ adminId }),
    }),
};

/** Platform-wide notification settings — one switch per event, applying to every project.
 *  This is the CLIENT-facing set (whether clients get notified). */
export const notificationSettingsApi = {
  list: () =>
    fetchApi<GlobalNotificationPreferenceDto[]>('/api/admin/manufacturing/notification-settings'),
  setPreference: (eventKey: string, enabled: boolean) =>
    fetchApi<{ ok: boolean }>(
      `/api/admin/manufacturing/notification-settings/${encodeURIComponent(eventKey)}`,
      { method: 'PATCH', body: JSON.stringify({ enabled }) },
    ),
};

/** ADMIN-facing counterpart of notificationSettingsApi — whether STAFF get notified
 *  (handover requests, quotation requests, client message digests). Same shared/org-wide
 *  model, same shape, different audience/endpoint. */
export const adminNotificationSettingsApi = {
  list: () =>
    fetchApi<GlobalNotificationPreferenceDto[]>('/api/admin/manufacturing/admin-notification-settings'),
  setPreference: (eventKey: string, enabled: boolean) =>
    fetchApi<{ ok: boolean }>(
      `/api/admin/manufacturing/admin-notification-settings/${encodeURIComponent(eventKey)}`,
      { method: 'PATCH', body: JSON.stringify({ enabled }) },
    ),
};

/** A logged-in CLIENT's own notification preferences — per-client (one client toggling an
 *  event off affects only them), unlike notificationSettingsApi/adminNotificationSettingsApi
 *  above, which are both shared/org-wide for their respective audience. */
export const clientNotificationSettingsApi = {
  list: () =>
    fetchApi<GlobalNotificationPreferenceDto[]>('/api/portal/notification-settings'),
  setPreference: (eventKey: string, enabled: boolean) =>
    fetchApi<{ ok: boolean }>(
      `/api/portal/notification-settings/${encodeURIComponent(eventKey)}`,
      { method: 'PATCH', body: JSON.stringify({ enabled }) },
    ),
};

export interface CustomerMessageDto {
  id: number;
  customerEmail: string;
  authorType: 'ADMIN' | 'CLIENT' | 'SYSTEM';
  authorName?: string;
  body?: string;
  attachmentUrl?: string;
  attachmentUrls?: string[];
  parentMessageId?: number | null;
  replyCount?: number;
  aiGenerated?: boolean;
  createdAt?: string;
  reactions?: MessageReactionSummaryDto[];
}

export interface CustomerThreadSummaryDto {
  messageId: number;
  rootAuthorName?: string;
  rootAuthorType: string;
  snippet: string;
  replyCount: number;
  lastReplyBy?: string;
  lastReplyAuthorType?: string;
  lastReplyAt?: string;
  createdAt?: string;
  unread: boolean;
}

/** Admin side of the customer-level General Chat — scoped by {customerEmail} path segment. */
export const adminCustomerChatApi = {
  listMessages: (customerEmail: string) =>
    fetchApi<CustomerMessageDto[]>(`/api/admin/manufacturing/customer-chat/${encodeURIComponent(customerEmail)}/messages`),
  postMessage: (customerEmail: string, body: string, opts?: { attachmentUrls?: string[]; parentMessageId?: number }) =>
    fetchApi<CustomerMessageDto>(`/api/admin/manufacturing/customer-chat/${encodeURIComponent(customerEmail)}/messages`, {
      method: 'POST',
      body: JSON.stringify({ body, attachmentUrls: opts?.attachmentUrls, parentMessageId: opts?.parentMessageId }),
    }),
  deleteMessage: (customerEmail: string, messageId: number) =>
    fetchApi<{ ok: boolean }>(`/api/admin/manufacturing/customer-chat/${encodeURIComponent(customerEmail)}/messages/${messageId}`, {
      method: 'DELETE',
    }),
  toggleReaction: (customerEmail: string, messageId: number, emoji: string) =>
    fetchApi<{ ok: boolean }>(`/api/admin/manufacturing/customer-chat/${encodeURIComponent(customerEmail)}/messages/${messageId}/reaction`, {
      method: 'PUT',
      body: JSON.stringify({ emoji }),
    }),
  /** Manufacturing Admin AI auto-reply status/controls for this customer's General Chat.
   *  Default is active — no admin has taken over yet. */
  aiStatus: (customerEmail: string) =>
    fetchApi<{ aiActive: boolean }>(`/api/admin/manufacturing/customer-chat/${encodeURIComponent(customerEmail)}/ai-status`),
  stopAi: (customerEmail: string) =>
    fetchApi<{ ok: boolean }>(`/api/admin/manufacturing/customer-chat/${encodeURIComponent(customerEmail)}/ai-stop`, {
      method: 'POST',
    }),
  resumeAi: (customerEmail: string) =>
    fetchApi<{ ok: boolean }>(`/api/admin/manufacturing/customer-chat/${encodeURIComponent(customerEmail)}/ai-resume`, {
      method: 'POST',
    }),
  searchMessages: (customerEmail: string, q: string) =>
    fetchApi<CustomerMessageDto[]>(`/api/admin/manufacturing/customer-chat/${encodeURIComponent(customerEmail)}/messages/search?q=${encodeURIComponent(q)}`),
  listThreads: (customerEmail: string) =>
    fetchApi<CustomerThreadSummaryDto[]>(`/api/admin/manufacturing/customer-chat/${encodeURIComponent(customerEmail)}/threads`),
  markThreadRead: (customerEmail: string, messageId: number) =>
    fetchApi<{ ok: boolean }>(`/api/admin/manufacturing/customer-chat/${encodeURIComponent(customerEmail)}/threads/${messageId}/read`, {
      method: 'POST',
    }),
  unreadCount: (customerEmail: string) =>
    fetchApi<{ count: number }>(`/api/admin/manufacturing/customer-chat/${encodeURIComponent(customerEmail)}/unread-count`),
  /** Unread counts for every chat. Pass emails only to ask about a few specific customers. */
  unreadCounts: (customerEmails?: string[]) =>
    fetchApi<Record<string, number>>(customerEmails && customerEmails.length
      ? `/api/admin/manufacturing/customer-chat/unread-counts?emails=${encodeURIComponent(customerEmails.join(','))}`
      : '/api/admin/manufacturing/customer-chat/unread-counts'),
  lastMessages: () =>
    fetchApi<Record<string, { text: string; authorType?: string; createdAt?: string }>>('/api/admin/manufacturing/customer-chat/last-messages'),
  getMessage: (customerEmail: string, messageId: number) =>
    fetchApi<CustomerMessageDto>(`/api/admin/manufacturing/customer-chat/${encodeURIComponent(customerEmail)}/messages/${messageId}`),

  // REQ-4 (Multiple Tags per Customer) — a customer can have any number of free-text admin
  // tags, unlike the old single-tag projectApi.setCustomerTag/getCustomerTags (left in place,
  // unused by this screen now, in case anything else — e.g. the AI tools — still relies on it).
  listTags: (customerEmail: string) =>
    fetchApi<CustomerTagDto[]>(`/api/admin/manufacturing/customer-chat/${encodeURIComponent(customerEmail)}/tags`),
  listTagsBatch: (customerEmails: string[]) =>
    fetchApi<Record<string, string[]>>(
      `/api/admin/manufacturing/customer-chat/tags?emails=${encodeURIComponent(customerEmails.join(','))}`,
    ),
  listKnownTags: () =>
    fetchApi<string[]>('/api/admin/manufacturing/customer-chat/tags/known'),
  addTag: (customerEmail: string, tagText: string) =>
    fetchApi<CustomerTagDto>(`/api/admin/manufacturing/customer-chat/${encodeURIComponent(customerEmail)}/tags`, {
      method: 'POST',
      body: JSON.stringify({ tagText }),
    }),
  removeTag: (customerEmail: string, tagId: number) =>
    fetchApi<{ ok: boolean }>(`/api/admin/manufacturing/customer-chat/${encodeURIComponent(customerEmail)}/tags/${tagId}`, {
      method: 'DELETE',
    }),

  // REQ-3 (Customer Chat — Tags, Filters & Chat Status) — Open/Priority/Closed triage status
  // per customer's General Chat. No status set yet means OPEN.
  getStatus: (customerEmail: string) =>
    fetchApi<{ status: CustomerChatStatus }>(`/api/admin/manufacturing/customer-chat/${encodeURIComponent(customerEmail)}/status`),
  getStatusBatch: (customerEmails: string[]) =>
    fetchApi<Record<string, CustomerChatStatus>>(
      `/api/admin/manufacturing/customer-chat/status?emails=${encodeURIComponent(customerEmails.join(','))}`,
    ),
  setStatus: (customerEmail: string, status: CustomerChatStatus) =>
    fetchApi<{ ok: boolean }>(`/api/admin/manufacturing/customer-chat/${encodeURIComponent(customerEmail)}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    }),
};

export type CustomerChatStatus = 'OPEN' | 'PRIORITY' | 'CLOSED';

/** One free-text admin tag on a customer — id is needed to remove it individually. */
export interface CustomerTagDto {
  id: number;
  customerEmail: string;
  tagText: string;
  createdAt: string;
}

/** Client side of the customer-level General Chat — always scoped to the logged-in user's own email. */
export const clientCustomerChatApi = {
  listMessages: () => fetchApi<CustomerMessageDto[]>('/api/portal/customer-chat/messages'),
  postMessage: (body: string, opts?: { attachmentUrls?: string[]; parentMessageId?: number }) =>
    fetchApi<CustomerMessageDto>('/api/portal/customer-chat/messages', {
      method: 'POST',
      body: JSON.stringify({ body, attachmentUrls: opts?.attachmentUrls, parentMessageId: opts?.parentMessageId }),
    }),
  deleteMessage: (messageId: number) =>
    fetchApi<{ ok: boolean }>(`/api/portal/customer-chat/messages/${messageId}`, { method: 'DELETE' }),
  toggleReaction: (messageId: number, emoji: string) =>
    fetchApi<{ ok: boolean }>(`/api/portal/customer-chat/messages/${messageId}/reaction`, {
      method: 'PUT',
      body: JSON.stringify({ emoji }),
    }),
  searchMessages: (q: string) =>
    fetchApi<CustomerMessageDto[]>(`/api/portal/customer-chat/messages/search?q=${encodeURIComponent(q)}`),
  listThreads: () => fetchApi<CustomerThreadSummaryDto[]>('/api/portal/customer-chat/threads'),
  markThreadRead: (messageId: number) =>
    fetchApi<{ ok: boolean }>(`/api/portal/customer-chat/threads/${messageId}/read`, { method: 'POST' }),
  unreadCount: () => fetchApi<{ count: number }>('/api/portal/customer-chat/unread-count'),
  getMessage: (messageId: number) =>
    fetchApi<CustomerMessageDto>(`/api/portal/customer-chat/messages/${messageId}`),
};

export interface AdminPortalAssignmentDto {
  adminId: number;
  fullProjectIds: number[];
  designAssignments: {
    projectId: number;
    designId: number;
    projectCode?: string;
    projectTitle?: string;
    designName?: string;
  }[];
}

export interface ProjectDesignCatalogDto {
  projectId: number;
  code: string;
  title: string;
  clientName?: string;
  designs: { id: number; name: string }[];
}

/** Super-admin portal assignment management (full project or per-design). */
export const portalAssignmentApi = {
  listPortalAdmins: () =>
    fetchApi<{
      adminId: number;
      name: string;
      email: string;
      fullProjectCount: number;
      partialProjectCount: number;
    }[]>('/api/admin/manufacturing/assignments/portal-admins'),
  getAssignments: (adminId: number) =>
    fetchApi<AdminPortalAssignmentDto>(`/api/admin/manufacturing/assignments/${adminId}`),
  setAssignments: (adminId: number, body: Pick<AdminPortalAssignmentDto, 'fullProjectIds' | 'designAssignments'>) =>
    fetchApi<AdminPortalAssignmentDto>(`/api/admin/manufacturing/assignments/${adminId}`, {
      method: 'PUT',
      body: JSON.stringify(body),
    }),
  projectsCatalog: () =>
    fetchApi<ProjectDesignCatalogDto[]>('/api/admin/manufacturing/assignments/projects-catalog'),
};

/** Client manufacturing project workspace — scoped to logged-in user's projects. */
export interface ProjectTagSuggestionDto {
  code: string;
  title: string;
  stage?: string;
}

export interface DesignTagSuggestionDto {
  id: number;
  name: string;
  stage?: string;
  projectCode: string;
  projectTitle: string;
}

export interface InvoiceTagSuggestionDto {
  id: number;
  reference: string;
  title: string;
  amount?: number;
  currency?: string;
  status: string;
}

export interface QuoteTagSuggestionDto {
  id: number;
  reference: string;
  title: string;
  total?: number;
  currency?: string;
  status: string;
}

export const clientProjectApi = {
  list: () => fetchApi<ManufacturingProjectDto[]>('/api/portal/projects'),
  aggregate: () => fetchApi<PortalAggregateDto>('/api/portal/projects/aggregate'),
  searchForTag: (q: string) =>
    fetchApi<ProjectTagSuggestionDto[]>(`/api/portal/projects/search?q=${encodeURIComponent(q)}`),
  searchDesignsForTag: (q: string) =>
    fetchApi<DesignTagSuggestionDto[]>(`/api/portal/projects/designs/search?q=${encodeURIComponent(q)}`),
  searchInvoicesForTag: (q: string) =>
    fetchApi<InvoiceTagSuggestionDto[]>(`/api/portal/projects/invoices/search?q=${encodeURIComponent(q)}`),
  searchQuotesForTag: (q: string) =>
    fetchApi<QuoteTagSuggestionDto[]>(`/api/portal/projects/quotes/search?q=${encodeURIComponent(q)}`),
  /** Private WhatsApp-style label the client sets on their own project — visible only to
   *  them, invisible to admins. Pass an empty/blank tag to clear it. */
  setTag: (code: string, tag: string) =>
    fetchApi<{ ok: boolean }>(`/api/portal/projects/${encodeURIComponent(code)}/tag`, {
      method: 'PATCH',
      body: JSON.stringify({ tag }),
    }),
  setDesignTag: (code: string, designId: number, tag: string) =>
    fetchApi<{ ok: boolean }>(`/api/portal/projects/${encodeURIComponent(code)}/designs/${designId}/tag`, {
      method: 'PATCH',
      body: JSON.stringify({ tag }),
    }),
  markActivityRead: (activityId: string) =>
    fetchApi<{ ok: boolean }>(`/api/portal/projects/activity/${encodeURIComponent(activityId)}/read`, {
      method: 'POST',
    }),
  paymentHistory: () => fetchApi<PaymentLinkPaymentDto[]>('/api/portal/projects/payment-history'),
  getByCode: (code: string, designId?: number, opts?: { includeMessages?: boolean; includeFinancials?: boolean }) => {
    const p = new URLSearchParams();
    if (designId != null) p.set('designId', String(designId));
    if (opts?.includeMessages === false) p.set('includeMessages', 'false');
    if (opts?.includeFinancials) p.set('includeFinancials', 'true');
    const q = p.toString();
    return fetchApi<ManufacturingProjectDetailDto>(
      `/api/portal/projects/${encodeURIComponent(code)}${q ? `?${q}` : ''}`,
    );
  },
  getChannelMessages: (code: string, designId?: number) => {
    const q = designId != null ? `?designId=${designId}` : '';
    return fetchApi<ProjectMessageDto[]>(
      `/api/portal/projects/${encodeURIComponent(code)}/messages${q}`,
    );
  },
  searchMessages: (code: string, q: string) =>
    fetchApi<ProjectMessageDto[]>(
      `/api/portal/projects/${encodeURIComponent(code)}/messages/search?q=${encodeURIComponent(q)}`,
    ),
  getMessage: (code: string, messageId: number) =>
    fetchApi<ProjectMessageDto>(`/api/portal/projects/${encodeURIComponent(code)}/messages/${messageId}`),
  listAttachments: (code: string) =>
    fetchApi<ProjectMessageDto[]>(`/api/portal/projects/${encodeURIComponent(code)}/attachments`),
  /** REQ-1 — client is read-only here; links are added/removed from the admin side only. */
  listResourceLinks: (code: string) =>
    fetchApi<ProjectResourceLinkDto[]>(`/api/portal/projects/${encodeURIComponent(code)}/resource-links`),
  /** REQ-2 — client is read-only here too; linking is admin-side only (AdminTechPacks.tsx). */
  listTechPacks: (code: string) =>
    fetchApi<ProjectTechPackSummary[]>(`/api/portal/projects/${encodeURIComponent(code)}/tech-packs`),
  getFinancialOverview: (code: string) =>
    fetchApi<FinancialOverviewDto>(`/api/portal/projects/${encodeURIComponent(code)}/financial-overview`),
  postMessage: (
    code: string,
    body: string,
    opts?: { attachmentUrls?: string[]; designId?: number; parentMessageId?: number },
  ) =>
    fetchApi<ProjectMessageDto>(`/api/portal/projects/${encodeURIComponent(code)}/messages`, {
      method: 'POST',
      body: JSON.stringify({
        body,
        ...(opts?.attachmentUrls != null ? { attachmentUrls: opts.attachmentUrls } : {}),
        ...(opts?.designId != null ? { designId: opts.designId } : {}),
        ...(opts?.parentMessageId != null ? { parentMessageId: opts.parentMessageId } : {}),
      }),
    }),
  deleteMessage: (code: string, messageId: number) =>
    fetchApi<{ ok: boolean }>(`/api/portal/projects/${encodeURIComponent(code)}/messages/${messageId}`, {
      method: 'DELETE',
    }),
  toggleReaction: (code: string, messageId: number, emoji: string) =>
    fetchApi<{ ok: boolean }>(`/api/portal/projects/${encodeURIComponent(code)}/messages/${messageId}/reaction`, {
      method: 'PUT',
      body: JSON.stringify({ emoji }),
    }),
  listThreads: (code: string) =>
    fetchApi<ProjectThreadSummaryDto[]>(`/api/portal/projects/${encodeURIComponent(code)}/threads`),
  markThreadRead: (code: string, messageId: number) =>
    fetchApi<{ ok: boolean }>(`/api/portal/projects/${encodeURIComponent(code)}/threads/${messageId}/read`, {
      method: 'POST',
    }),
  createDesign: (code: string, name: string, imageUrl?: string, description?: string) =>
    fetchApi<ProjectDesignDto>(`/api/portal/projects/${encodeURIComponent(code)}/designs`, {
      method: 'POST',
      body: JSON.stringify({ name, imageUrl, description }),
    }),
  renameDesign: (code: string, designId: number, name: string, imageUrl?: string) =>
    fetchApi<ProjectDesignDto>(
      `/api/portal/projects/${encodeURIComponent(code)}/designs/${designId}`,
      { method: 'PATCH', body: JSON.stringify({ name, ...(imageUrl != null ? { imageUrl } : {}) }) },
    ),
  renameProject: (code: string, title: string) =>
    fetchApi<ManufacturingProjectDto>(
      `/api/portal/projects/${encodeURIComponent(code)}`,
      { method: 'PATCH', body: JSON.stringify({ title }) },
    ),
  getQuote: (code: string, quoteId: number) =>
    fetchApi<ManufacturingQuoteDto>(
      `/api/portal/projects/${encodeURIComponent(code)}/quotes/${quoteId}`,
    ),
};

// ===============================
// Feature 3 — Portal AI ("Sara AI")
// ===============================
// Not an /api/admin route, so fetchApi supplies the shopper's authToken automatically —
// same auth as the rest of clientProjectApi above. The reply is posted directly into the
// project feed by the backend and returned as the created ProjectMessageDto, so the caller
// just needs to insert it into the message list (or let the STOMP/SSE feed deliver it).
export const portalAiChatApi = {
  sendMessage: (
    code: string,
    data: {
      threadId: string | null;
      userMessage: string;
      designId?: number | null;
      parentMessageId?: number | null;
      uploadedImageUrls?: string[];
    },
  ) =>
    fetchApi<PortalAiChatTurnResponse>(`/api/portal/ai-chat/projects/${encodeURIComponent(code)}/message`, {
      method: 'POST',
      body: JSON.stringify(data),
    }),
};

export interface PortalAiChatTurnResponse {
  message: ProjectMessageDto;
  threadId: string;
  portalRedirect?: {
    route: string;
    label?: string;
    orderId?: string;
    projectCode?: string;
    inquiryId?: string;
    invoiceId?: string;
  } | null;
}

export interface ProjectAiHandoverDto {
  id: number;
  projectId: number;
  designId?: number | null;
  clientEmail: string;
  status: 'REQUESTED' | 'CLAIMED' | 'CLOSED' | string;
  reason?: string;
  claimedByAdminId?: number | null;
  createdAt?: string;
  claimedAt?: string;
  /** SYSTEM's pick of who should handle this right now (an online admin at request time) —
   *  distinct from claimedByAdminId, which is whichever admin actually opened it. Null means
   *  nobody was available when this was created (a pending request). */
  assignedAdminId?: number | null;
  customerName?: string | null;
  requestType?: 'GENERAL' | 'CALL' | 'APPOINTMENT' | string;
  requirementSummary?: string | null;
  preferredTime?: string | null;
  /** Null for a General Chat request (no single project). */
  projectCode?: string | null;
  projectTitle?: string | null;
}

export interface PortalAggregateDto {
  projects: ManufacturingProjectDto[];
  threads: (ProjectThreadSummaryDto & { projectCode: string; projectTitle: string })[];
  attachments: {
    id: number;
    projectCode: string;
    projectTitle: string;
    attachmentUrl: string;
    authorName?: string;
    createdAt?: string;
  }[];
  quotes: {
    id: number;
    projectCode: string;
    projectTitle: string;
    reference: string;
    title?: string;
    total?: number;
    currency?: string;
    status: string;
  }[];
  invoices: {
    id: number;
    projectCode: string;
    projectTitle: string;
    reference: string;
    quoteReference?: string;
    title?: string;
    amount?: number;
    currency?: string;
    status: string;
  }[];
  payments: {
    invoiceId: number;
    projectCode: string;
    projectTitle: string;
    reference: string;
    amount?: number;
    currency?: string;
    paidAt?: string;
  }[];
  readActivityIds: string[];
}

export interface ManufacturingInvoiceDto {
  id: number;
  reference: string;
  quoteId?: number;
  quoteReference?: string;
  inquiryId?: number;
  title: string;
  amount: number;
  currency: string;
  clientName?: string;
  clientEmail?: string;
  status: 'PENDING' | 'PAID' | 'CANCELLED';
  doc?: Record<string, unknown> | null;
  paymentLinkCode?: string;
  pdfUrl?: string;
  createdAt?: string;
  updatedAt?: string;
  /** Full value of the quote this invoice references — informational lineage only,
   *  never used to compute a balance (quotation and invoice are independent entities). */
  quoteTotal?: number;
  /** Only present on the response of sendInvoice() — see DeliveryChannelStatusDto above. */
  whatsapp?: DeliveryChannelStatusDto;
}

export const invoiceApi = {
  list: (quote?: string) =>
    fetchApi<ManufacturingInvoiceDto[]>(`/api/admin/manufacturing/invoices${quote ? `?quote=${encodeURIComponent(quote)}` : ''}`),
  get: (id: number) => fetchApi<ManufacturingInvoiceDto>(`/api/admin/manufacturing/invoices/${id}`),
  create: (data: { quoteId: number; title?: string; amount: number; send?: boolean }) =>
    fetchApi<ManufacturingInvoiceDto>('/api/admin/manufacturing/invoices', { method: 'POST', body: JSON.stringify(data) }),
  savePdf: (id: number, pdfUrl: string) =>
    fetchApi<ManufacturingInvoiceDto>(`/api/admin/manufacturing/invoices/${id}/pdf`, { method: 'PATCH', body: JSON.stringify({ pdfUrl }) }),
  send: (id: number, pdfBase64?: string) =>
    fetchApi<ManufacturingInvoiceDto>(`/api/admin/manufacturing/invoices/${id}/send`, { method: 'POST', body: JSON.stringify({ pdfBase64 }) }),
  sendReceipt: (id: number, pdfUrl?: string) =>
    fetchApi<{ email: boolean; whatsapp: boolean; clientEmail?: string }>(`/api/admin/manufacturing/invoices/${id}/send-receipt`, { method: 'POST', body: JSON.stringify({ pdfUrl }) }),
  cancel: (id: number) =>
    fetchApi<ManufacturingInvoiceDto>(`/api/admin/manufacturing/invoices/${id}/cancel`, { method: 'POST' }),
};

// ---- Tech Pack documents (shared with the standalone Tech Pack Studio) ----
export interface TechPackSummary {
  id: string;
  name: string;
  isTemplate: boolean;
  /** REQ-2 (Tech Pack Creation, Saving & Project Linking) — the ManufacturingProject this
   *  tech pack is linked to, if any. Null/undefined = unlinked. */
  projectId?: number | null;
  updatedAt: string;
}
export const techPackApi = {
  list: (template?: boolean) =>
    fetchApi<TechPackSummary[]>(
      `/api/admin/tech-packs${template === undefined ? '' : `?template=${template}`}`,
    ),
  /** projectId: omit to leave unchanged, pass null to unlink. */
  patch: (id: string, data: { name?: string; isTemplate?: boolean; projectId?: number | null }) =>
    fetchApi<TechPackSummary>(`/api/admin/tech-packs/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),
  duplicate: (id: string, name?: string) =>
    fetchApi<TechPackSummary>(`/api/admin/tech-packs/${encodeURIComponent(id)}/duplicate`, {
      method: 'POST',
      body: JSON.stringify({ name }),
    }),
  remove: (id: string) =>
    fetchApi<void>(`/api/admin/tech-packs/${encodeURIComponent(id)}`, { method: 'DELETE' }),
};

/** REQ-2 — tech packs linked to one project's Resources ("Tech Packs" pane). */
export interface ProjectTechPackSummary {
  id: string;
  name: string;
  isTemplate: boolean;
  updatedAt: string;
}

// ---- Maintenance activity log (store-admin Maintenance page) ----
export interface MaintenanceLogDto {
  id: number;
  title: string;
  detail?: string;
  category: string; // FIX | CRASH | IMPROVEMENT | DEPLOY | OTHER
  occurredAt: string;
  createdAt: string;
}
export const maintenanceLogApi = {
  list: () => fetchApi<MaintenanceLogDto[]>('/api/admin/maintenance-logs'),
  create: (data: { title: string; detail?: string; category?: string; occurredAt?: string }) =>
    fetchApi<MaintenanceLogDto>('/api/admin/maintenance-logs', { method: 'POST', body: JSON.stringify(data) }),
  remove: (id: number) =>
    fetchApi<void>(`/api/admin/maintenance-logs/${id}`, { method: 'DELETE' }),
};

export const paymentLinkApi = {
  // public
  resolve: (opts: { code?: string; quote?: string }) => {
    const p = new URLSearchParams();
    if (opts.code) p.set('code', opts.code);
    if (opts.quote) p.set('quote', opts.quote);
    return fetchApi<ResolvedPayTarget>(`/api/pay/resolve?${p.toString()}`);
  },
  createOrder: (data: {
    code?: string; quote?: string; amount: number; currency?: string; gateway: string;
    payerName?: string; payerEmail?: string; payerPhone?: string;
  }) => fetchApi<{ orderData: Record<string, unknown>; gateway: string; paymentRecordId: number }>(
    '/api/pay/create-order', { method: 'POST', body: JSON.stringify(data) }),
  verify: (data: any) => fetchApi<{ status: string; paymentId?: string; message?: string }>(
    '/api/pay/verify', { method: 'POST', body: JSON.stringify(data) }),
  /** Full invoice data for a link — only resolves once that invoice is PAID. */
  getPaidInvoice: (code: string) => fetchApi<ManufacturingInvoiceDto>(`/api/pay/${encodeURIComponent(code)}/paid-invoice`),
  /** Upload a freshly-rendered PAID-stamped PDF right after payment; triggers the receipt email/WhatsApp. */
  savePaidPdf: (code: string, pdfUrl: string) =>
    fetchApi<{ ok: boolean }>(`/api/pay/${encodeURIComponent(code)}/paid-pdf`, { method: 'POST', body: JSON.stringify({ pdfUrl }) }),

  // admin
  list: () => fetchApi<PaymentLinkDto[]>('/api/admin/payment-links'),
  create: (data: Partial<PaymentLinkDto>) =>
    fetchApi<PaymentLinkDto>('/api/admin/payment-links', { method: 'POST', body: JSON.stringify(data) }),
  setActive: (id: number, active: boolean) =>
    fetchApi<PaymentLinkDto>(`/api/admin/payment-links/${id}/active`, { method: 'PATCH', body: JSON.stringify({ active }) }),
  listAllPayments: () => fetchApi<PaymentLinkPaymentDto[]>('/api/admin/payment-links/payments/all'),
  paymentsForLink: (id: number) => fetchApi<PaymentLinkPaymentDto[]>(`/api/admin/payment-links/${id}/payments`),
};

// ===============================
// Admin sidebar notification badges
// ===============================
export interface AdminNotificationCounts {
  inquiries: number;
  orders: number;
  paymentLinks: number;
  paymentHistory: number;
}

export const notificationApi = {
  counts: () => fetchApi<AdminNotificationCounts>('/api/admin/notifications/counts'),
  markRead: (section: 'inquiries' | 'orders' | 'payment_links' | 'payment_history') =>
    fetchApi<{ readAt: string }>(`/api/admin/notifications/${section}/read`, { method: 'POST' }),
};

// ===============================
// Admin Currency Multipliers API
// ===============================
export const currencyMultiplierAdminApi = {
  getAll: () => fetchApi<any[]>('/api/admin/currency-multipliers'),
  create: (data: { currencyCode: string; multiplier: number; rateToInr?: number }) =>
    fetchApi<any>('/api/admin/currency-multipliers', { method: 'POST', body: JSON.stringify(data) }),
  update: (id: number, data: { currencyCode?: string; multiplier?: number; rateToInr?: number | null }) =>
    fetchApi<any>(`/api/admin/currency-multipliers/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  delete: (id: number) =>
    fetchApi<void>(`/api/admin/currency-multipliers/${id}`, { method: 'DELETE' }),
};

// ===============================
// API Logs API (Admin)
// ===============================
export interface ApiLogDTO {
  id: number;
  apiEndpoint: string;
  httpMethod: string;
  statusCode: number;
  errorFlag: 'GREEN' | 'ORANGE' | 'RED';
  country: string;
  device: string;
  ipAddress: string;
  timestamp: string;
  userId?: number;
  userEmail?: string;
  responseTimeMs?: number;
  userAgent?: string;
}

export interface ApiLogDetailDTO extends ApiLogDTO {
  errorMessage?: string;
  stackTrace?: string;
  requestBody?: string;
  requestParams?: string;
}

export interface ApiLogStatsDTO {
  totalLogs: number;
  greenCount: number;
  orangeCount: number;
  redCount: number;
  todayTotal: number;
  todayGreen: number;
  todayOrange: number;
  todayRed: number;
}

export interface BulkDeleteRequest {
  ids?: number[];
  errorFlag?: string;
  olderThan?: string;
  endpoint?: string;
  deleteAll?: boolean;
}

/** Envelope returned by backend PagedResponse. */
export interface PagedResponse<T> {
  content: T[];
  totalElements: number;
  totalPages: number;
  page: number;
  size: number;
}

export interface SystemHealthBrief {
  windowHours: number;
  from: string;
  to: string;
  healthPercent: number;
  requestsPerMinute: number;
  totalRequests: number;
  okCount: number;
  serverErrorCount: number;
  clientErrorCount: number;
  authNoiseSuppressed: number;
  slowCount: number;
  serverErrorRatePercent: number;
  slowRatePercent: number;
  avgResponseMs: number;
  maxResponseMs: number;
  incidentCount: number;
  incidents: { from: string; to: string; serverErrors: number; severity?: 'WARN' | 'CRITICAL' | string }[];
  topFailingEndpoints: {
    method: string;
    endpoint: string;
    failures: number;
    serverErrors: number;
    sampleError?: string;
  }[];
  notes: string[];
}

export interface HealthAlertRecipient {
  id: number;
  name?: string | null;
  email?: string | null;
  phone?: string | null;
  notifyEmail: boolean;
  notifyWhatsapp: boolean;
  dailyDigest: boolean;
  enabled: boolean;
}

export type HealthAlertRecipientInput = Partial<Omit<HealthAlertRecipient, 'id'>>;

export interface ApiLogIngestSettings {
  successSampleRate: number;
  slowThresholdMs: number;
  updatedAt?: string | null;
  updatedBy?: string | null;
}

export interface VpsUsage { totalMb: number; usedMb: number; availableMb: number; usedPercent: number }
export interface VpsApp {
  name: string;
  status: string;
  uptimeSeconds: number | null;
  restarts: number | null;
  memoryMb: number | null;
  cpuPercent: number | null;
}
export interface VpsServiceCheck { name: string; port: number; up: boolean; responseMs: number | null }
export interface VpsIncident {
  id: number;
  kind: string;
  subject: string;
  severity: 'WARN' | 'CRITICAL' | string;
  message: string;
  startedAt: string;
  resolvedAt: string | null;
  open: boolean;
}
export interface VpsHealth {
  available: boolean;
  message?: string | null;
  sampledAt?: string;
  stale?: boolean;
  status?: 'OK' | 'WARN' | 'CRITICAL';
  reasons?: string[];
  cpuPercent?: number | null;
  load1?: number | null;
  load5?: number | null;
  load15?: number | null;
  cores?: number | null;
  ram?: VpsUsage;
  swap?: VpsUsage;
  disk?: { totalGb: number; usedGb: number; freeGb: number; usedPercent: number };
  uptimeSeconds?: number | null;
  failedUnits?: number | null;
  rebootRequired?: boolean | null;
  postgres?: { used: number | null; max: number | null; usedPercent: number | null };
  apps?: VpsApp[];
  services?: VpsServiceCheck[];
  certs?: { domain: string; daysLeft: number | null }[];
  backup?: { latestAt: string | null; ageHours: number | null } | null;
  restartsLast24h?: number;
  activeIncidents?: VpsIncident[];
  recentIncidents?: VpsIncident[];
  incidentsLast24h?: number;
  thresholds?: { ramWarn: number; ramCritical: number; diskWarn: number; diskCritical: number; cpuWarn: number };
}
export interface VpsHistoryPoint {
  t: string;
  cpu: number | null;
  ram: number | null;
  disk: number | null;
  swap: number | null;
  load1: number | null;
  appsUp: number;
  appsTotal: number;
  pgUsed: number;
}
export interface VpsHistory {
  hours: number;
  from: string;
  to: string;
  points: VpsHistoryPoint[];
  peakRamPercent: number;
  peakCpuPercent: number;
  peakDiskPercent: number;
  avgRamPercent: number;
  avgCpuPercent: number;
}

export interface LiveVisitors {
  liveNow: number;
  byArea: Record<string, number>;
  topPages: { path: string; visitors: number }[];
  peakToday: number;
  peakTodayAt: string | null;
  uniqueToday: number;
  engagedToday: number;
  uniqueYesterday: number;
  engagedYesterday: number;
  avgUnique7d: number;
  days: { day: string; unique: number; engaged: number; peak: number }[];
  hours: number;
  history: { t: string; live: number; peak: number }[];
}

export interface IncidentRca {
  id: number;
  createdAt: string;
  triggerKind: 'API_INCIDENT' | 'VPS_INCIDENT' | 'REPEATING_ERROR' | 'STARTUP_CRASH' | 'MANUAL' | string;
  sourceRef?: string | null;
  service: string;
  windowFrom: string;
  windowTo: string;
  fingerprint?: string | null;
  title: string;
  errorCount: number;
  distinctErrors: number;
  status: 'DONE' | 'AI_FAILED' | 'NO_EVIDENCE' | string;
  severity?: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL' | string | null;
  confidence?: 'LOW' | 'MEDIUM' | 'HIGH' | string | null;
  summary?: string | null;
  rootCause?: string | null;
  evidence?: string | null;
  affected?: string | null;
  suggestedFix?: string | null;
  model?: string | null;
  tokensIn?: number | null;
  tokensOut?: number | null;
  bundleChars?: number | null;
  logBytesRead?: number | null;
  bundle?: string | null;
}

export interface JobHealthBrief {
  windowHours: number;
  from: string;
  to: string;
  localFailureCount: number;
  failuresByType: Record<string, number>;
  recentFailures: Array<{
    id: number;
    jobType: string;
    source?: string;
    message?: string;
    createdAt?: string;
  }>;
  notificationDelivery?: {
    available: boolean;
    successCount: number;
    failedCount: number;
    failedByChannel?: Record<string, number>;
    error?: string;
  } | null;
  notes?: string[];
}

export const logsApi = {
  getLogs: (params: {
    page?: number;
    size?: number;
    errorFlag?: string;
    endpoint?: string;
    startDate?: string;
    endDate?: string;
    search?: string;
    sortBy?: string;
    sortDir?: 'asc' | 'desc';
  }) => {
    const searchParams = new URLSearchParams();
    if (params.page !== undefined) searchParams.set('page', params.page.toString());
    if (params.size !== undefined) searchParams.set('size', params.size.toString());
    if (params.errorFlag && params.errorFlag !== 'all') searchParams.set('errorFlag', params.errorFlag);
    if (params.endpoint && params.endpoint !== 'all') searchParams.set('endpoint', params.endpoint);
    if (params.startDate) searchParams.set('startDate', params.startDate);
    if (params.endDate) searchParams.set('endDate', params.endDate);
    if (params.search) searchParams.set('search', params.search);
    if (params.sortBy) searchParams.set('sortBy', params.sortBy);
    if (params.sortDir) searchParams.set('sortDir', params.sortDir);
    return fetchApi<{
      content: ApiLogDTO[];
      totalElements: number;
      totalPages: number;
      number: number;
      size: number;
      first: boolean;
      last: boolean;
    }>(`/api/admin/logs?${searchParams}`);
  },
  
  getLogById: (id: number) => fetchApi<ApiLogDetailDTO>(`/api/admin/logs/${id}`),
  
  getStats: () => fetchApi<ApiLogStatsDTO>('/api/admin/logs/stats'),

  getAlertRecipients: () => fetchApi<HealthAlertRecipient[]>('/api/admin/system-health/recipients'),
  createAlertRecipient: (data: HealthAlertRecipientInput) =>
    fetchApi<HealthAlertRecipient>('/api/admin/system-health/recipients', { method: 'POST', body: JSON.stringify(data) }),
  updateAlertRecipient: (id: number, data: HealthAlertRecipientInput) =>
    fetchApi<HealthAlertRecipient>(`/api/admin/system-health/recipients/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteAlertRecipient: (id: number) =>
    fetchApi<void>(`/api/admin/system-health/recipients/${id}`, { method: 'DELETE' }),

  getHealthBrief: (windowHours = 24) =>
    fetchApi<SystemHealthBrief>(`/api/admin/system-health/brief?windowHours=${windowHours}`),

  getJobHealth: (windowHours = 24) =>
    fetchApi<JobHealthBrief>(`/api/admin/system-health/jobs?windowHours=${windowHours}`),

  getRcaList: (days = 14) => fetchApi<IncidentRca[]>(`/api/admin/system-health/rca?days=${days}&limit=100`),
  getRca: (id: number) => fetchApi<IncidentRca>(`/api/admin/system-health/rca/${id}`),
  analyzeRca: (service: string, minutes: number) =>
    fetchApi<IncidentRca>('/api/admin/system-health/rca/analyze', { method: 'POST', body: JSON.stringify({ service, minutes }) }),
  listDbSnapshots: () =>
    fetchApi<{ name: string; sizeBytes: number; createdAt: string }[]>('/api/admin/system-health/db-snapshots'),
  downloadDbSnapshot: async (name: string) => {
    const response = await fetch(`${API_BASE_URL}/api/admin/system-health/db-snapshots/${encodeURIComponent(name)}/download`, {
      headers: { Authorization: `Bearer ${localStorage.getItem('adminToken') || ''}` },
    });
    if (!response.ok) throw new Error(response.status === 403 ? 'Only the main admin can download snapshots' : 'Download failed');
    const blob = await response.blob();
    const url = window.URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.URL.revokeObjectURL(url);
  },
  getVisitors: (hours = 24) => fetchApi<LiveVisitors>(`/api/admin/system-health/visitors?hours=${hours}`),
  getVpsHealth: () => fetchApi<VpsHealth>('/api/admin/system-health/vps'),
  getVpsHistory: (hours = 24) => fetchApi<VpsHistory>(`/api/admin/system-health/vps/history?hours=${hours}`),
  getVpsIncidents: (days = 7) => fetchApi<VpsIncident[]>(`/api/admin/system-health/vps/incidents?days=${days}`),

  getLogIngestSettings: () =>
    fetchApi<ApiLogIngestSettings>('/api/admin/system-health/log-ingest'),

  updateLogIngestSettings: (data: { successSampleRate: number; slowThresholdMs: number }) =>
    fetchApi<ApiLogIngestSettings>('/api/admin/system-health/log-ingest', {
      method: 'PUT',
      body: JSON.stringify(data),
    }),
  
  getEndpoints: () => fetchApi<string[]>('/api/admin/logs/endpoints'),
  
  bulkDelete: (request: BulkDeleteRequest) => 
    fetchApi<{ success: boolean; deletedCount: number; message: string }>('/api/admin/logs/bulk', {
      method: 'DELETE',
      body: JSON.stringify(request),
    }),
  
  /** Sends the 24-hour health summary right now to the alert recipients (main admin). */
  sendHealthSummaryNow: () =>
    fetchApi<{ sent: number; message: string }>('/api/admin/system-health/send-summary', { method: 'POST' }),
  /** Deletes log rows that are only bots probing for /.env, *.php and similar. */
  cleanupScannerNoise: () =>
    fetchApi<{ deleted: number; message: string }>('/api/admin/logs/scanner-noise', { method: 'DELETE' }),

  cleanup: (daysOld?: number, errorFlag?: string) => {
    const params = new URLSearchParams();
    if (daysOld !== undefined) params.set('daysOld', daysOld.toString());
    if (errorFlag) params.set('errorFlag', errorFlag);
    return fetchApi<{ success: boolean; deletedCount: number; message: string }>(`/api/admin/logs/cleanup?${params}`, {
      method: 'DELETE',
    });
  },
};

export default {
  products: productsApi,
  plainProducts: plainProductsApi,
  designs: designsApi,
  categories: categoriesApi,
  cms: cmsApi,
  blog: blogApi,
  faq: faqApi,
  customConfig: customConfigApi,
  cart: cartApi,
  checkout: checkoutApi,
  wishlist: wishlistApi,
  order: orderApi,
  coupon: couponApi,
  shipping: shippingApi,
  adminAuth: adminAuthApi,
  adminUsers: adminUsersApi,
  adminManagement: adminManagementApi,
  dashboard: dashboardApi,
  user: userApi,
  auth: authApi,
  currency: currencyApi,
  payment: paymentApi,
  logs: logsApi,
};

// ===============================
// AI Product Creation (Gemini, backend-driven)
// ===============================
export const aiProductApi = {
  status: () =>
    fetchApi<{ configured: boolean; credits: number; plans: any[] }>('/api/admin/ai/status'),
  creditPlans: () => fetchApi<any[]>('/api/admin/ai/credit-plans'),
  // IP-based one-time spotlight: has this IP seen the "new feature" highlight?
  spotlightSeen: () => fetchApi<{ seen: boolean; configured: boolean }>('/api/admin/ai/spotlight-seen'),
  markSpotlightSeen: () => fetchApi<{ seen: boolean }>('/api/admin/ai/spotlight-seen', { method: 'POST' }),
  // messages: [{ role: 'user'|'assistant', content, imageUrls? }], categories: [{id,name}]
  chat: (data: {
    messages: Array<{ role: 'user' | 'assistant'; content: string; imageUrls?: string[] }>;
    categories?: Array<{ id: number; name: string }>;
  }) =>
    fetchApi<{
      assistantMessage: string;
      options?: Array<{ label: string; value: string }>;
      inputMode?: 'options' | 'text' | 'number' | 'upload';
      inputField?: 'price' | 'variantPrice' | 'hsn' | 'gst' | string;
      inputDefault?: string;
      expectsImage: boolean;
      ready: boolean;
      draftProduct: any | null;
      summary: string | null;
    }>('/api/admin/ai/product-chat', { method: 'POST', body: JSON.stringify(data) }),
  // create the confirmed draft (a ProductRequest) -> returns the created ProductDto
  create: (draftProduct: any) =>
    fetchApi<any>('/api/admin/ai/product-create', { method: 'POST', body: JSON.stringify(draftProduct) }),
};

// ===============================
// Site-wide AI Chat API
// ===============================

export type ChatInputType = 'FREE_TEXT' | 'BUTTONS' | 'DROPDOWN' | 'MULTI_SELECT';

export interface ChatOptionDto {
  label: string;
  value: string;
}

export interface VisualCardDto {
  title: string;
  imageUrl?: string | null;
  subtitle?: string | null;
  linkUrl?: string | null;
}

export interface AuthPromptDto {
  reasonToolName: string;
  message: string;
}

export interface PortalRedirectDto {
  route: string;
  label: string;
  orderId?: string | null;
  projectCode?: string | null;
  inquiryId?: string | null;
  invoiceId?: string | null;
}

export interface ProductPageContextDto {
  productId: number | null;
  slug: string | null;
  name: string | null;
  type: string | null;
  descriptionSummary: string | null;
  price: number | null;
  salePrice: number | null;
  fabric: string | null;
  gsm: number | null;
  selectedVariantLabels: string[];
  categoryName: string | null;
}

export interface CategoryPageContextDto {
  categoryName: string | null;
  path: string | null;
  activeFilters: { key: string; value: string }[];
  resultCount: number | null;
}

export interface CartLineDto {
  name: string;
  productType?: string | null;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
  baseFabricPerMeter?: number | null;
  fabricDiscountPerMeter?: number | null;
  effectiveFabricPerMeter?: number | null;
  printPerMeter?: number | null;
}

export interface CartAdjustmentDto {
  label: string;
  amount: number;
}

export interface CartPageContextDto {
  lines: CartLineDto[];
  subtotal: number | null;
  discounts: CartAdjustmentDto[];
  tax: number | null;
  shipping: number | null;
  grandTotal: number | null;
}

export interface PageContextDto {
  pageType: 'HOME' | 'PRODUCT_DETAIL' | 'CATEGORY' | 'CART' | 'CHECKOUT' | 'ORDER_CONFIRMATION' | 'CMS' | 'OTHER';
  /** Browser origin of the page the chat is open on, e.g. http://localhost:5173 or https://www.studiosara.in */
  siteOrigin?: string | null;
  /**
   * WEB (website widget) keeps storefront URLs. MOBILE asks the model/tools for Expo deep links.
   * Omit or WEB for backward compatibility.
   */
  clientType?: 'WEB' | 'MOBILE' | null;
  product?: ProductPageContextDto | null;
  category?: CategoryPageContextDto | null;
  cart?: CartPageContextDto | null;
  checkout?: unknown;
  orderConfirmation?: unknown;
  cms?: unknown;
}

export interface AiChatTurnRequest {
  threadId: string | null;
  userMessage: string;
  uploadedImageUrls?: string[] | null;
  pageContext?: PageContextDto | null;
}

export interface TableCardDto {
  title: string | null;
  columns: string[];
  rows: string[][];
}

export interface AiChatTurnResponse {
  threadId: string;
  replyText: string;
  inputType: ChatInputType;
  options: ChatOptionDto[];
  allowOther: boolean;
  visualCards: VisualCardDto[];
  table: TableCardDto | null;
  suggestedFollowUps: string[];
  authPrompt: AuthPromptDto | null;
  portalRedirect: PortalRedirectDto | null;
  justLinkedToAccount: boolean;
}

export interface ChatAuthResultDto {
  token: string;
  refreshToken?: string;
  email: string;
  threadId: string;
}

export interface ChatMessageMetadataDto {
  visualCards: VisualCardDto[] | null;
  table: TableCardDto | null;
  portalRedirect: PortalRedirectDto | null;
}

export interface ChatHistoryMessageDto {
  role: 'USER' | 'ASSISTANT';
  content: string;
  createdAt: string;
  metadata: ChatMessageMetadataDto | null;
}

export interface ChatHistoryResponseDto {
  threadId: string;
  messages: ChatHistoryMessageDto[];
}

export interface ChatSessionSummaryDto {
  threadId: string;
  title: string;
  updatedAt: string;
}

/**
 * Site-wide AI chat widget. `sendMessage` follows the same optional-auth pattern as the rest
 * of the app: fetchApi attaches `authToken` automatically when present (logged-in customer),
 * and omits it for guests — the backend resolves guest-vs-authenticated from that header.
 */
export type AiChatStreamHandlers = {
  onStatus?: (message: string) => void;
  /** The assistant restarted its answer — drop whatever text was streamed so far. */
  onReset?: () => void;
  onDelta?: (text: string) => void;
  onDone?: (response: AiChatTurnResponse) => void;
  onError?: (message: string) => void;
};

/** Applies one `event:\ndata:\n\n` SSE frame to the caller's handlers. */
function applySseFrame(chunk: string, handlers: AiChatStreamHandlers) {
  const normalized = chunk.replace(/\r/g, '');
  if (!normalized.trim()) return;
  let eventName = 'message';
  let data = '';
  for (const line of normalized.split('\n')) {
    if (line.startsWith('event:')) eventName = line.slice(6).trim();
    else if (line.startsWith('data:')) data += (data ? '\n' : '') + line.slice(5).trimStart();
  }
  if (!data) return;
  let payload: Record<string, unknown>;
  try {
    payload = JSON.parse(data) as Record<string, unknown>;
  } catch {
    return;
  }
  switch (eventName) {
    case 'status':
      if (typeof payload.message === 'string') handlers.onStatus?.(payload.message);
      break;
    case 'reset':
      handlers.onReset?.();
      break;
    case 'delta':
      if (typeof payload.text === 'string') handlers.onDelta?.(payload.text);
      break;
    case 'done': {
      const nested = payload.response as AiChatTurnResponse | undefined;
      if (nested?.replyText != null) handlers.onDone?.(nested);
      break;
    }
    case 'error':
      handlers.onError?.(typeof payload.message === 'string' ? payload.message : 'Ask Sara could not finish that reply.');
      break;
    default:
      break;
  }
}

export const aiChatApi = {
  sendMessage: (data: AiChatTurnRequest) =>
    fetchApi<AiChatTurnResponse>('/api/chat/message', { method: 'POST', body: JSON.stringify(data) }),
  /**
   * Progressive twin of `sendMessage` — same request contract, but consumes
   * `/api/chat/message/stream` via the browser's native `fetch` (which, unlike React Native's
   * default fetch that mobile had to work around with `expo/fetch`, already exposes a real
   * `ReadableStream` here) so the reply types out live instead of arriving all at once.
   */
  sendMessageStream: async (data: AiChatTurnRequest, handlers: AiChatStreamHandlers = {}): Promise<AiChatTurnResponse> => {
    const token = localStorage.getItem('authToken');
    const response = await fetch(`${API_BASE_URL}/api/chat/message/stream`, {
      method: 'POST',
      headers: {
        Accept: 'text/event-stream',
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(data),
    });
    if (!response.ok) {
      const body = await response.json().catch(() => ({ message: response.statusText }));
      throw new Error(body.message || 'Something went wrong.');
    }
    if (!response.body) {
      throw new Error('Ask Sara closed the stream without a reply. Please try again.');
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let finalResponse: AiChatTurnResponse | null = null;
    let streamError: string | null = null;
    const wrappedHandlers: AiChatStreamHandlers = {
      ...handlers,
      onDone: (r) => {
        finalResponse = r;
        handlers.onDone?.(r);
      },
      onError: (m) => {
        streamError = m;
        handlers.onError?.(m);
      },
    };

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const parts = buffer.split(/\n\n/);
      buffer = parts.pop() || '';
      for (const part of parts) applySseFrame(part, wrappedHandlers);
    }
    if (buffer.trim()) applySseFrame(buffer, wrappedHandlers);

    if (streamError) throw new Error(streamError);
    if (!finalResponse) throw new Error('Ask Sara closed the stream without a reply. Please try again.');
    return finalResponse;
  },
  requestOtp: (email: string, threadId: string | null) =>
    fetchApi<void>('/api/chat/auth/request-otp', {
      method: 'POST',
      body: JSON.stringify({ email, threadId }),
    }),
  verifyOtp: (email: string, otp: string, threadId: string | null) =>
    fetchApi<ChatAuthResultDto>('/api/chat/auth/verify-otp', {
      method: 'POST',
      body: JSON.stringify({ email, otp, threadId }),
    }),
  /** Rehydrates a thread's full history after a hard reload wipes React state. */
  getHistory: (threadId: string) =>
    fetchApi<ChatHistoryResponseDto>(`/api/chat/thread/${threadId}/history`, { method: 'GET' }),
  /** "New chat": permanently deletes this thread server-side. */
  deleteThread: (threadId: string) =>
    fetchApi<void>(`/api/chat/thread/${threadId}`, { method: 'DELETE' }),
  /** Lists every chat session belonging to the logged-in customer. Requires auth. */
  listThreads: () => fetchApi<ChatSessionSummaryDto[]>('/api/chat/threads', { method: 'GET' }),
  /** Image upload (Feature 4). FormData, so it bypasses fetchApi's JSON content-type default. */
  uploadImage: async (file: File): Promise<{ url: string }> => {
    const formData = new FormData();
    formData.append('file', file);
    const token = localStorage.getItem('authToken');
    const response = await fetch(`${API_BASE_URL}/api/chat/upload-image`, {
      method: 'POST',
      headers: token ? { Authorization: `Bearer ${token}` } : undefined,
      body: formData,
    });
    if (!response.ok) {
      const body = await response.json().catch(() => ({ error: 'Upload failed.' }));
      throw new Error(body.error || 'Upload failed.');
    }
    return response.json();
  },
};

// ===============================
// Admin AI chat (Feature 2 — /admin-sara ops copilot)
// ===============================

export type AdminPageType =
  | 'DASHBOARD'
  | 'ORDER_DETAIL'
  | 'PRODUCT_EDIT'
  | 'CMS'
  | 'USERS'
  | 'OTHER';

export interface AdminPageContextDto {
  pageType: AdminPageType;
  route?: string | null;
  /** Stable Ops AI page key, e.g. store.roles / store.product-edit */
  pageKey?: string | null;
  orderId?: number | null;
  orderNumber?: string | null;
  productId?: number | null;
  userEmail?: string | null;
  cmsTab?: string | null;
  /** Background Ask-AI focus — system prompt only, not shown in the chat bubble. */
  focusHint?: string | null;
}

export interface AdminPageBriefDto {
  key: string;
  title: string;
  purpose: string;
  mainApis: string[];
  permissionCodes: string[];
  tips: string[];
}

export interface AdminAiChatTurnRequest {
  threadId?: string | null;
  userMessage: string;
  uploadedImageUrls?: string[] | null;
  adminPageContext?: AdminPageContextDto | null;
}

/**
 * Admin-only AI assistant. Paths under `/api/admin/**` so fetchApi attaches `adminToken`.
 */
// ---- AI Context: client-authored extra prompt points per AI persona ----
export interface AiPersonaOptionDto {
  id: string;
  label: string;
}

export interface AiPromptDirectiveDto {
  id: number;
  personaId: string;
  body: string;
  sortOrder: number;
  active: boolean;
  createdByAdminEmail: string | null;
  updatedAt: string | null;
}

/**
 * Extra prompt points layered onto each AI's hardcoded system prompt. The system prompt stays
 * primary; these take precedence only where the two conflict (the backend states that rule to
 * the model — see AiPromptDirectiveService). Main-admin only.
 */
export const aiContextApi = {
  listPersonas: () => fetchApi<AiPersonaOptionDto[]>('/api/admin/ai-context/personas'),
  list: (personaId: string) =>
    fetchApi<AiPromptDirectiveDto[]>(`/api/admin/ai-context/${encodeURIComponent(personaId)}`),
  /** The exact block appended to this AI's prompt right now, precedence preamble included. */
  preview: (personaId: string) =>
    fetchApi<{ rendered: string }>(`/api/admin/ai-context/${encodeURIComponent(personaId)}/preview`),
  create: (personaId: string, body: string, sortOrder?: number) =>
    fetchApi<AiPromptDirectiveDto>(`/api/admin/ai-context/${encodeURIComponent(personaId)}`, {
      method: 'POST',
      body: JSON.stringify({ body, ...(sortOrder != null ? { sortOrder } : {}) }),
    }),
  update: (personaId: string, id: number, patch: { body?: string; sortOrder?: number; active?: boolean }) =>
    fetchApi<AiPromptDirectiveDto>(`/api/admin/ai-context/${encodeURIComponent(personaId)}/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
  remove: (personaId: string, id: number) =>
    fetchApi<{ ok: boolean }>(`/api/admin/ai-context/${encodeURIComponent(personaId)}/${id}`, {
      method: 'DELETE',
    }),
};

export const adminAiChatApi = {
  sendMessage: (data: AdminAiChatTurnRequest) =>
    fetchApi<AiChatTurnResponse>('/api/admin/ai-chat/message', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  /** Fetch Ops AI page brief when the widget opens (or page key changes). */
  getPageBrief: (params: { key?: string; route?: string }) => {
    const qs = new URLSearchParams();
    if (params.key) qs.set('key', params.key);
    if (params.route) qs.set('route', params.route);
    return fetchApi<AdminPageBriefDto>(`/api/admin/ai-chat/page-brief?${qs.toString()}`, {
      method: 'GET',
    });
  },
  getHistory: (threadId: string) =>
    fetchApi<ChatHistoryResponseDto>(`/api/admin/ai-chat/thread/${threadId}/history`, {
      method: 'GET',
    }),
  deleteThread: (threadId: string) =>
    fetchApi<void>(`/api/admin/ai-chat/thread/${threadId}`, { method: 'DELETE' }),
  listThreads: () =>
    fetchApi<ChatSessionSummaryDto[]>('/api/admin/ai-chat/threads', { method: 'GET' }),
  uploadImage: async (file: File, folder?: string): Promise<{ url: string }> => {
    const formData = new FormData();
    formData.append('file', file);
    if (folder) formData.append('folder', folder);
    const token = localStorage.getItem('adminToken');
    const response = await fetch(`${API_BASE_URL}/api/admin/ai-chat/upload-image`, {
      method: 'POST',
      headers: token ? { Authorization: `Bearer ${token}` } : undefined,
      body: formData,
    });
    if (!response.ok) {
      const body = await response.json().catch(() => ({ error: 'Upload failed.' }));
      throw new Error(body.error || 'Upload failed.');
    }
    return response.json();
  },
};

// ===============================
// WhatsApp API
// ===============================

// ===============================
// Runtime config (DB-backed settings, main admin only)
// ===============================
export interface RuntimeConfigItem {
  key: string;
  category: string;
  secret: boolean;
  /** Plain value, or `••••last4` for secrets. */
  value: string | null;
  set: boolean;
  source: 'DB' | 'FILE';
  updatedAt: string | null;
  updatedBy: string | null;
}

export interface RuntimeConfigAuditItem {
  id: number;
  key: string;
  category: string | null;
  secret: boolean;
  action: string;
  oldValue: string | null;
  newValue: string | null;
  changedBy: string | null;
  changedAt: string;
}

export interface RuntimeConfigAuditPage {
  content: RuntimeConfigAuditItem[];
  page: number;
  size: number;
  totalElements: number;
  totalPages: number;
}

export const runtimeConfigApi = {
  list: () => fetchApi<RuntimeConfigItem[]>('/api/admin/runtime-config'),
  audit: (q: string, page: number, size = 20) =>
    fetchApi<RuntimeConfigAuditPage>(
      `/api/admin/runtime-config/audit?q=${encodeURIComponent(q)}&page=${page}&size=${size}`,
    ),
  update: (key: string, value: string) =>
    fetchApi<void>(`/api/admin/runtime-config/${encodeURIComponent(key)}`, {
      method: 'PUT',
      body: JSON.stringify({ value }),
    }),
};


// ---- Marketplace (themes and add-ons: trial, purchase, on/off) ----
export type MarketplaceStatus = 'AVAILABLE' | 'TRIAL' | 'TRIAL_ENDED' | 'OWNED';
export interface MarketplaceItemState {
  key: string;
  kind: string;
  name: string;
  priceInr: number;
  trialDays: number;
  status: MarketplaceStatus;
  enabled: boolean;
  /** On and licensed: the storefront is wearing it right now. */
  live: boolean;
  trialStartedAt: string | null;
  trialEndsAt: string | null;
  secondsLeft: number;
  purchasedAt: string | null;
}

export const marketplaceApi = {
  list: () => fetchApi<MarketplaceItemState[]>('/api/admin/marketplace'),
  get: (key: string) => fetchApi<MarketplaceItemState>(`/api/admin/marketplace/${encodeURIComponent(key)}`),
  startTrial: (key: string) =>
    fetchApi<MarketplaceItemState>(`/api/admin/marketplace/${encodeURIComponent(key)}/trial`, { method: 'POST' }),
  setEnabled: (key: string, enabled: boolean) =>
    fetchApi<MarketplaceItemState>(`/api/admin/marketplace/${encodeURIComponent(key)}/enabled`, {
      method: 'PUT',
      body: JSON.stringify({ enabled }),
    }),
};


// ---- WhatsApp bot workflow (stored on the WhatsApp service; reached through the backend) ----
export interface BotFlowIssue {
  level: 'error' | 'warning';
  nodeId?: string | null;
  text: string;
}
export interface BotFlowState {
  draft: any | null;
  published: any | null;
  publishedVersion: number;
  publishedAt: string | null;
  updatedAt: string | null;
  issues: BotFlowIssue[];
  /** The bot may answer customers right now: licence live and a flow published. */
  live: boolean;
}

export const botApi = {
  getFlow: () => fetchApi<BotFlowState>(`${waCloud}/bot/flow`),
  saveDraft: (flow: unknown) =>
    fetchApi<{ flow: any; issues: BotFlowIssue[]; dropped: string[] }>(`${waCloud}/bot/flow/draft`, { method: 'PUT', body: JSON.stringify(flow) }),
  publish: () => fetchApi<{ publishedVersion: number; publishedAt: string; live: boolean }>(`${waCloud}/bot/flow/publish`, { method: 'POST' }),
};

// ---- The AI assistant inside the bot builder: it proposes changes, the builder previews and applies them ----
export interface BotAssistOp {
  op: 'add' | 'update' | 'delete' | 'connect' | 'disconnect';
  ref?: string;
  kind?: string;
  id?: string;
  ids?: string[];
  from?: string;
  to?: string;
  handle?: string;
  fields?: Record<string, unknown>;
}
export const botAssistApi = {
  assist: (body: { instruction: string; flow: unknown; issues: string[]; history: { role: 'user' | 'assistant'; text: string }[] }) =>
    fetchApi<{ ops: BotAssistOp[]; notes: string; dropped: number }>('/api/admin/bot-assist', { method: 'POST', body: JSON.stringify(body) }),
};
