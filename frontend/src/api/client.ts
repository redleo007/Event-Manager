import axios, {
  AxiosAdapter,
  AxiosRequestConfig,
  InternalAxiosRequestConfig,
} from 'axios';

// Lightweight client-side response cache to avoid refetching unchanged data
type CachePolicy = {
  enabled?: boolean;
  ttlMs?: number;
  forceRefresh?: boolean;
  key?: string;
};

type CachedConfig = InternalAxiosRequestConfig & { cache?: CachePolicy };

const responseCache = new Map<string, { data: any; timestamp: number; ttl: number }>();
const DEFAULT_CACHE_TTL = 15000; // 15 seconds keeps UI snappy without going stale
export const AUTH_TOKEN_KEY = 'auth_token';
export const AUTH_USER_KEY = 'auth_user';

const getStoredToken = (): string | null => {
  try {
    return localStorage.getItem(AUTH_TOKEN_KEY);
  } catch (err) {
    console.warn('[auth] Unable to read token from storage', err);
    return null;
  }
};

const clearStoredAuth = () => {
  try {
    localStorage.removeItem(AUTH_TOKEN_KEY);
    localStorage.removeItem(AUTH_USER_KEY);
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new Event('auth:cleared'));
    }
  } catch (err) {
    console.warn('[auth] Unable to clear auth storage', err);
  }
};

const buildCacheKey = (config: CachedConfig) => {
  const method = (config.method ?? 'get').toUpperCase();
  const url = config.url ?? '';
  const params = config.params ? JSON.stringify(config.params) : '';
  const data = config.data ? JSON.stringify(config.data) : '';
  return `${method}:${url}?p=${params}&d=${data}`;
};

// Build a normalized API base URL with a single /api and no TLS surprises in dev
const buildBaseUrl = () => {
  const raw = (import.meta.env.VITE_API_URL as string | undefined)?.trim();

  // If not provided, rely on dev proxy (/api)
  if (!raw) return '/api';

  // Drop trailing slashes
  let base = raw.replace(/\/+$/, '');

  // Avoid duplicate /api (env should NOT include it)
  if (base.toLowerCase().endsWith('/api')) {
    base = base.slice(0, -4);
  }

  // Local dev safety: if someone sets https://localhost without TLS, downgrade to http
  if (base.startsWith('https://localhost')) {
    base = base.replace('https://', 'http://');
  }

  return `${base}/api`;
};

const API_BASE_URL = buildBaseUrl();

export const api = axios.create({
  baseURL: API_BASE_URL,
  headers: {
    'Content-Type': 'application/json',
  },
});

const DEMO_TOKEN = 'eventz-demo-token';

const demoAdapter: AxiosAdapter = (config) => {
  const method = (config.method ?? 'get').toLowerCase();
  const url = (config.url ?? '').toLowerCase();
  const isUserDemo = getStoredToken() === DEMO_TOKEN &&
    localStorage.getItem(AUTH_USER_KEY)?.includes('"role":"user"');

  if (method !== 'get' && isUserDemo) {
    return Promise.reject({
      config,
      response: {
        status: 403,
        statusText: 'Forbidden',
        data: { error: 'Write operations are disabled in the demo user account.' },
        headers: {},
      },
      message: 'Write operations are disabled in the demo user account.',
    });
  }

  let data: any = { success: true };

  if (url.includes('/auth/me')) {
    data = {
      user: {
        id: 'demo-admin',
        name: 'Demo Admin',
        email: 'admin@demo.eventz',
        role: 'admin',
        status: 'approved',
      },
    };
  } else if (url.includes('/auth/admin/pending')) {
    data = { pending: [] };
  } else if (url.includes('/dashboard/stats')) {
    data = { totalEvents: 8, activeParticipants: 124, noShows: 9, blocklistedParticipants: 6 };
  } else if (url.includes('/dashboard/overview') || url.includes('/dashboard/summary')) {
    data = {
      lastEvent: {
        name: 'Community Tech Meetup',
        date: '2026-12-18',
        participantCount: 42,
        attendanceCount: 36,
        noShowCount: 6,
        blocklistedInEvent: 1,
      },
      lastUpdated: new Date().toISOString(),
    };
  } else if (url.includes('/events')) {
    data = [
      { id: 'demo-event-1', name: 'Community Tech Meetup', date: '2026-12-18T18:00:00Z', location: 'Innovation Hub', description: 'Monthly community meetup', created_at: '2026-12-01T10:00:00Z' },
      { id: 'demo-event-2', name: 'Design Systems Workshop', date: '2026-12-22T15:00:00Z', location: 'Design Lab', description: 'Hands-on workshop', created_at: '2026-12-02T10:00:00Z' },
      { id: 'demo-event-3', name: 'Year-end Social', date: '2026-12-30T19:00:00Z', location: 'The Loft', description: 'Team celebration', created_at: '2026-12-05T10:00:00Z' },
    ];
  } else if (url.includes('/participants')) {
    data = [
      { id: 'demo-participant-1', name: 'Aisha Khan', email: 'aisha@example.com', phone: '+1 555 0101', status: 'active' },
      { id: 'demo-participant-2', name: 'Marcus Lee', email: 'marcus@example.com', phone: '+1 555 0102', status: 'active' },
      { id: 'demo-participant-3', name: 'Priya Shah', email: 'priya@example.com', phone: '+1 555 0103', status: 'blocklisted' },
    ];
  } else if (url.includes('/attendance')) {
    data = [
      { id: 'demo-attendance-1', participant_name: 'Aisha Khan', event_name: 'Community Tech Meetup', status: 'present' },
      { id: 'demo-attendance-2', participant_name: 'Marcus Lee', event_name: 'Community Tech Meetup', status: 'absent' },
    ];
  } else if (url.includes('/no-shows')) {
    data = [
      { id: 'demo-noshow-1', participant_name: 'Marcus Lee', event_name: 'Community Tech Meetup', no_show_count: 2 },
    ];
  } else if (url.includes('/blocklist')) {
    data = [
      { id: 'demo-block-1', participant_name: 'Priya Shah', reason: 'Repeated no-shows', created_at: '2026-12-10T12:00:00Z' },
    ];
  } else if (url.includes('/settings')) {
    data = { no_show_limit: 2, auto_block_enabled: true };
  } else if (method !== 'get') {
    data = { success: true, message: 'Demo change completed successfully' };
  }

  return Promise.resolve({
    data: { success: true, data, timestamp: new Date().toISOString() },
    status: 200,
    statusText: 'OK',
    headers: {},
    config,
    request: {},
  });
};

// Authentication API
export const authAPI = {
  login: (data: { email: string; password: string; mode?: 'admin' | 'user' }) => api.post('/auth/login', data),
  signup: (data: { name: string; email: string; password: string; confirmPassword: string; role?: 'admin' | 'user' }) => api.post('/auth/signup', data),
  me: () => api.get('/auth/me'),
  getPendingAdmins: (options?: { forceRefresh?: boolean }) =>
    api.get('/auth/admin/pending', { cache: { forceRefresh: options?.forceRefresh, ttlMs: 5000 } } as AxiosRequestConfig),
  approveAdmin: (userId: string) => api.post('/auth/admin/approve', { user_id: userId, userId }),
};

// Serve cached GET responses when fresh; fall back to network otherwise
api.interceptors.request.use((config: InternalAxiosRequestConfig) => {
  const cachedConfig = config as CachedConfig;
  const token = getStoredToken();
  if (token) {
    cachedConfig.headers = cachedConfig.headers ?? {};
    (cachedConfig.headers as Record<string, string>).Authorization = `Bearer ${token}`;
  }

  if (token === DEMO_TOKEN) {
    cachedConfig.adapter = demoAdapter;
  }

  const method = (cachedConfig.method ?? 'get').toLowerCase();
  const cacheConfig = cachedConfig.cache ?? {};
  const cacheKey = cacheConfig.key ?? buildCacheKey(cachedConfig);
  const ttl = cacheConfig.ttlMs ?? DEFAULT_CACHE_TTL;

  cachedConfig.cache = { ...cacheConfig, key: cacheKey, ttlMs: ttl };

  const shouldUseCache = method === 'get' && cacheConfig.enabled !== false && !cacheConfig.forceRefresh;

  if (shouldUseCache) {
    const cached = cacheKey ? responseCache.get(cacheKey) : null;
    const isFresh = cached && Date.now() - cached.timestamp < cached.ttl;

    if (cached && isFresh) {
      cachedConfig.adapter = (adapterConfig => Promise.resolve({
        data: cached.data,
        status: 200,
        statusText: 'OK',
        headers: adapterConfig.headers ?? {},
        config: adapterConfig,
        request: {},
      })) as AxiosAdapter;
    }
  }

  return cachedConfig;
});

// Events API
export const eventsAPI = {
  create: (data: any) => api.post('/events', data),
  getAll: () => api.get('/events'),
  getById: (id: string) => api.get(`/events/${id}`),
  update: (id: string, data: any) => api.put(`/events/${id}`, data),
  delete: (id: string) => api.delete(`/events/${id}`),
  // Event-scoped participant and attendance management
  getParticipants: (eventId: string) => api.get(`/events/${eventId}/participants`),
  getAttendance: (eventId: string) => api.get(`/events/${eventId}/participants/attendance`),
  deleteAllParticipants: (eventId: string) => api.delete(`/events/${eventId}/participants`),
  deleteSelectedParticipants: (eventId: string, participantIds: string[]) => 
    api.post(`/events/${eventId}/participants/bulk-delete`, { participant_ids: participantIds }),
  deleteAllAttendance: (eventId: string) => api.delete(`/events/${eventId}/participants/attendance`),
  deleteSelectedAttendance: (eventId: string, attendanceIds: string[]) =>
    api.post(`/events/${eventId}/participants/attendance/bulk-delete`, { attendance_ids: attendanceIds }),
  undoDelete: (eventId: string, type: 'participant' | 'attendance', undoToken: string) =>
    api.post(`/events/${eventId}/participants/undo-delete`, { type, undo_token: undoToken }),
};

// Participants API
export const participantsAPI = {
  create: (data: any) => api.post('/participants', data),
  createWithEvent: (data: any) => api.post('/participants/with-event', data),
  bulkCreateWithEvent: (data: any) => api.post('/participants/bulk-import', data),
  bulkCreateWithEventBatch: (data: any) => api.post('/participants/bulk-import-batch', data),
  getAll: (includeBlocklisted: boolean = false) =>
    api.get('/participants', { params: { includeBlocklisted } }),
  getById: (id: string) => api.get(`/participants/${id}`),
  update: (id: string, data: any) => api.put(`/participants/${id}`, data),
  getActiveCount: () => api.get('/participants/stats/active'),
  getBlocklistedCount: () => api.get('/participants/stats/blocklisted'),
};

// Attendance API
export const attendanceAPI = {
  mark: (data: any) => api.post('/attendance', data),
  bulkImport: (data: any) => api.post('/attendance/bulk-import', data),
  bulkImportBatch: (data: any) => api.post('/attendance/bulk-import-batch', data),
  getByEvent: (eventId: string) => api.get(`/attendance/event/${eventId}`),
  getByParticipant: (participantId: string) => api.get(`/attendance/participant/${participantId}`),
  update: (id: string, status: string) => api.put(`/attendance/${id}`, { status }),
  delete: (id: string) => api.delete(`/attendance/${id}`),
  getStats: () => api.get('/attendance/stats/overview'),
  // unwrap payload so callers receive the JSON body directly
  getNoShows: () => api.get('/no-shows').then(r => r.data),
  getNoShowsByParticipant: () => api.get('/no-shows/by-participant'),
};

// Blocklist API
export const blocklistAPI = {
  add: (data: any) => api.post('/blocklist', data),
  getAll: () => api.get('/blocklist'),
  remove: (participantId: string) => api.delete(`/blocklist/${participantId}`),
};

// Imports API
export const importsAPI = {
  getByEvent: (eventId: string, days: number = 30) => api.get('/imports', { params: { event_id: eventId, days } }),
  getHistoryLast30Days: (eventId: string) => api.get('/imports', { params: { event_id: eventId, days: 30 } }),
  getSession: (sessionId: string) => api.get(`/imports/${sessionId}`),
  delete: (sessionId: string) => api.delete(`/imports/${sessionId}`),
};

// Settings API
export const settingsAPI = {
  get: () => api.get('/settings'),
  update: (data: any) => api.put('/settings', data),
};

// Dashboard API
export const dashboardAPI = {
  getStats: (forceRefresh: boolean = false) =>
    api.get('/dashboard/stats', { cache: { forceRefresh, ttlMs: 12000 } } as AxiosRequestConfig),
  getSummary: () =>
    api.get('/dashboard/summary', { cache: { ttlMs: 20000 } } as AxiosRequestConfig),
  getOverview: (forceRefresh: boolean = false) =>
    api.get('/dashboard/overview', { cache: { forceRefresh, ttlMs: 20000 } } as AxiosRequestConfig),
};

// Normalize responses, populate cache for GETs, and clear cache after mutations
api.interceptors.response.use(
  (response) => {
    const config = response.config as CachedConfig;
    const method = (config.method ?? 'get').toLowerCase();
    const cacheConfig = config.cache ?? {};
    const cacheKey = cacheConfig.key ?? buildCacheKey(config);
    const ttl = cacheConfig.ttlMs ?? DEFAULT_CACHE_TTL;

    // response.data contains the ApiResponse { success, data, timestamp }
    const responseData = response.data;
    const normalizedData =
      responseData && (responseData as any).data !== undefined ? (responseData as any).data : responseData;

    // Write-through cache for GET requests
    const shouldCache = method === 'get' && cacheConfig.enabled !== false;
    if (shouldCache && cacheKey) {
      responseCache.set(cacheKey, { data: normalizedData, timestamp: Date.now(), ttl });
    }

    // Mutations should invalidate stale GET caches to keep pages current
    if (method !== 'get') {
      responseCache.clear();
    }

    return {
      ...response,
      data: normalizedData,
    };
  },
  (error) => {
    const status = error.response?.status;
    if ((status === 401 || status === 403) && getStoredToken() !== DEMO_TOKEN) {
      clearStoredAuth();
    }

    const message = error.response?.data?.error || error.message || 'An error occurred';
    const err = new Error(message) as Error & { status?: number };
    err.status = status;
    return Promise.reject(err);
  }
);
