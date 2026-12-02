import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { api, uploadSourceFile } from './client';
import type {
  Category,
  ComicDetailResponse,
  ComicListResult,
  DownloadTask,
  DownloadTaskDetail,
  ExploreResult,
  HistoryItem,
  LibraryItem,
  LocalComicCard,
  LocalComicDetail,
  LocalChapter,
  LoginResponse,
  LogLine,
  PagesResponse,
  Paged,
  ProgressInfo,
  ReaderSettings,
  RootInfo,
  ScanJob,
  SessionResponse,
  Settings,
  SourceDetail,
  SourceInfo,
  SystemInfo,
} from './types';

/* =============================== 查询键 =============================== */

export interface LibraryParams {
  categoryId?: number | null;
  tag?: string;
  q?: string;
  sort?: string;
  page?: number;
  pageSize?: number;
}

export interface LocalListParams {
  sort?: string;
  q?: string;
  rootId?: string;
  page?: number;
  pageSize?: number;
}

export const qk = {
  session: ['session'] as const,
  settings: ['settings'] as const,
  systemInfo: ['system', 'info'] as const,
  logs: (limit: number, source?: string) => ['system', 'logs', limit, source ?? ''] as const,
  sources: ['sources', 'list'] as const,
  source: (key: string | null) => ['sources', 'detail', key] as const,
  explorePages: (key: string | null) => ['sources', 'explore', key] as const,
  explore: (key: string | null, index: number, page: number, next: string | null) =>
    ['sources', 'explore', key, index, page, next] as const,
  search: (key: string | null, q: string, options: string, page: number) =>
    ['sources', 'search', key, q, options, page] as const,
  comic: (key: string | null, id: string | null) => ['comic', key, id] as const,
  onlinePages: (key: string | null, id: string | null, chapterId: string | null) =>
    ['pages', 'online', key, id, chapterId] as const,
  localComics: (params: LocalListParams) => ['local', 'comics', params] as const,
  localComic: (id: number | null) => ['local', 'comic', id] as const,
  localPages: (id: number | null, chapter: string | null) => ['local', 'pages', id, chapter] as const,
  localRoots: ['local', 'roots'] as const,
  scanJob: (jobId: string | null) => ['local', 'scan', jobId] as const,
  library: (params: LibraryParams) => ['library', params] as const,
  categories: ['categories'] as const,
  history: (limit: number) => ['history', limit] as const,
  progress: (key: string, id: string) => ['progress', key, id] as const,
  downloads: ['downloads'] as const,
  download: (id: number | null) => ['downloads', id] as const,
};

/* ================================ 认证 ================================ */

export function useSession(options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: qk.session,
    queryFn: () => api.get<SessionResponse>('/auth/session'),
    retry: false,
    staleTime: 30_000,
    enabled: options?.enabled ?? true,
  });
}

export function useLogin() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { password: string; remember: boolean }) => api.post<LoginResponse>('/auth/login', body),
    onSuccess: () => {
      void qc.invalidateQueries();
      void qc.invalidateQueries({ queryKey: qk.session });
    },
  });
}

export function useLogout() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.post<void>('/auth/logout'),
    onSuccess: () => {
      qc.clear();
      void qc.invalidateQueries({ queryKey: qk.session });
    },
  });
}

export function useLogoutAll() {
  return useMutation({
    mutationFn: () => api.post<void>('/auth/logout-all'),
  });
}

/* ============================== 设置 / 系统 ============================== */

export interface SettingsPatch {
  reader?: Partial<ReaderSettings>;
  appearance?: Partial<Settings['appearance']>;
  library?: Partial<Settings['library']>;
  downloads?: Partial<Settings['downloads']>;
}

export function useSettings(options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: qk.settings,
    queryFn: () => api.get<Settings>('/settings'),
    staleTime: 5 * 60_000,
    enabled: options?.enabled ?? true,
  });
}

export function usePatchSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (patch: SettingsPatch) => api.patch<Settings>('/settings', patch),
    onSuccess: (data) => {
      // 仅在返回完整设置时更新缓存，避免异常响应覆盖本地设置
      if (data && typeof data === 'object' && 'reader' in data) qc.setQueryData(qk.settings, data);
    },
  });
}

export function useSystemInfo() {
  return useQuery({
    queryKey: qk.systemInfo,
    queryFn: () => api.get<SystemInfo>('/system/info'),
    staleTime: 30_000,
  });
}

export function useSystemLogs(limit = 200, source?: string) {
  return useQuery({
    queryKey: qk.logs(limit, source),
    queryFn: () => api.get<{ lines: LogLine[] }>('/system/logs', { limit, source }),
    staleTime: 5_000,
  });
}

export function useClearCache() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (scope: 'thumbs' | 'images' | 'archives' | 'all') =>
      api.post<{ freedBytes: number }>('/system/cache/clear', { scope }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: qk.systemInfo });
    },
  });
}

/* ================================ 源 ================================ */

export function useSources() {
  return useQuery({
    queryKey: qk.sources,
    queryFn: () => api.get<{ sources: SourceInfo[] }>('/sources'),
    staleTime: 30_000,
  });
}

export function useSource(key: string | null) {
  return useQuery({
    queryKey: qk.source(key),
    queryFn: () => api.get<SourceDetail>(`/sources/${encodeURIComponent(key ?? '')}`),
    enabled: !!key,
    staleTime: 60_000,
    retry: false,
  });
}

export function useToggleSource() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (vars: { key: string; enabled: boolean }) =>
      api.patch<unknown>(`/sources/${encodeURIComponent(vars.key)}`, { enabled: vars.enabled }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: qk.sources });
    },
  });
}

export function useDeleteSource() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (vars: { key: string; purge?: boolean }) =>
      api.del<void>(`/sources/${encodeURIComponent(vars.key)}`, vars.purge ? { purge: 1 } : undefined),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: qk.sources });
    },
  });
}

export function useReloadSource() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (key: string) => api.post<unknown>(`/sources/${encodeURIComponent(key)}/reload`),
    onSuccess: (_data, key) => {
      void qc.invalidateQueries({ queryKey: qk.sources });
      void qc.invalidateQueries({ queryKey: qk.source(key) });
    },
  });
}

export function useImportSourceCode() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (vars: { code: string; fileName: string; overwrite?: boolean }) =>
      api.post<{ source: SourceInfo }>(
        '/sources/import',
        { code: vars.code, fileName: vars.fileName },
        vars.overwrite ? { overwrite: 1 } : undefined,
      ),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: qk.sources });
    },
  });
}

export function useImportSourceFile() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (vars: { file: File; overwrite?: boolean }) => uploadSourceFile(vars.file, vars.overwrite ?? false),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: qk.sources });
    },
  });
}

export function useImportFromDir() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (path: string) =>
      api.post<{ imported: string[]; failed: { file: string; error: string }[] }>('/sources/import-from-dir', { path }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: qk.sources });
    },
  });
}

export function useSourceLogin() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (vars: { key: string; account: string; password: string }) =>
      api.post<{ ok: boolean }>(`/sources/${encodeURIComponent(vars.key)}/account/login`, {
        account: vars.account,
        password: vars.password,
      }),
    onSuccess: (_d, vars) => {
      void qc.invalidateQueries({ queryKey: qk.sources });
      void qc.invalidateQueries({ queryKey: qk.source(vars.key) });
    },
  });
}

export function useSourceCookieLogin() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (vars: { key: string; values: string[] }) =>
      api.post<{ ok: boolean }>(`/sources/${encodeURIComponent(vars.key)}/account/cookies`, { values: vars.values }),
    onSuccess: (_d, vars) => {
      void qc.invalidateQueries({ queryKey: qk.sources });
      void qc.invalidateQueries({ queryKey: qk.source(vars.key) });
    },
  });
}

export function useSourceLogout() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (key: string) => api.post<void>(`/sources/${encodeURIComponent(key)}/account/logout`),
    onSuccess: (_d, key) => {
      void qc.invalidateQueries({ queryKey: qk.sources });
      void qc.invalidateQueries({ queryKey: qk.source(key) });
    },
  });
}

/* ============================== 源内容 ============================== */

export function useExplorePages(key: string | null, enabled = true) {
  return useQuery({
    queryKey: qk.explorePages(key),
    queryFn: () => api.get<{ pages: { index: number; title: string; type: string }[] }>(
      `/sources/${encodeURIComponent(key ?? '')}/explore`,
    ),
    enabled: !!key && enabled,
    staleTime: 5 * 60_000,
    retry: false,
  });
}

export function useExplore(
  key: string | null,
  index: number,
  page: number,
  next: string | null,
  enabled = true,
) {
  return useQuery({
    queryKey: qk.explore(key, index, page, next),
    queryFn: () =>
      api.get<ExploreResult>(`/sources/${encodeURIComponent(key ?? '')}/explore/${index}`, { page, next }),
    enabled: !!key && enabled,
    staleTime: 60_000,
    retry: false,
  });
}

export function useSearch(
  key: string | null,
  q: string,
  options: string,
  page: number,
  enabled = true,
) {
  return useQuery({
    queryKey: qk.search(key, q, options, page),
    queryFn: () =>
      api.get<ComicListResult>(`/sources/${encodeURIComponent(key ?? '')}/search`, { q, page, options }),
    enabled: !!key && enabled,
    staleTime: 30_000,
    retry: false,
  });
}

export function useComicDetail(key: string | null, comicId: string | null) {
  return useQuery({
    queryKey: qk.comic(key, comicId),
    queryFn: () =>
      api.get<ComicDetailResponse>(`/sources/${encodeURIComponent(key ?? '')}/comic`, { comicId }),
    enabled: !!key && !!comicId,
    staleTime: 60_000,
    retry: false,
  });
}

export function useOnlinePages(key: string | null, comicId: string | null, chapterId: string | null, enabled = true) {
  return useQuery({
    queryKey: qk.onlinePages(key, comicId, chapterId),
    queryFn: () =>
      api.get<PagesResponse>(`/sources/${encodeURIComponent(key ?? '')}/comic/pages`, {
        comicId,
        chapterId,
      }),
    enabled: !!key && !!comicId && enabled,
    staleTime: 5 * 60_000,
    retry: false,
  });
}

/* ============================== 本地漫画 ============================== */

export function useLocalRoots() {
  return useQuery({
    queryKey: qk.localRoots,
    queryFn: () => api.get<{ roots: RootInfo[] }>('/local/roots'),
    staleTime: 60_000,
  });
}

export function useAddRoot() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { id: string; label: string; path: string; writable?: boolean }) =>
      api.post<unknown>('/local/roots', body),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: qk.localRoots });
      void qc.invalidateQueries({ queryKey: qk.systemInfo });
    },
  });
}

export function useDeleteRoot() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.del<void>(`/local/roots/${encodeURIComponent(id)}`),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: qk.localRoots });
      void qc.invalidateQueries({ queryKey: qk.systemInfo });
    },
  });
}

export function useStartScan() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { rootId?: string; full?: boolean }) =>
      api.post<{ jobId: string }>('/local/scan', body),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['local', 'scan'] });
    },
  });
}

export function useScanJob(jobId: string | null, enabled = true) {
  return useQuery({
    queryKey: qk.scanJob(jobId),
    queryFn: () => api.get<ScanJob>(`/local/scan/${encodeURIComponent(jobId ?? '')}`),
    enabled: !!jobId && enabled,
    refetchInterval: (query) => {
      const status = query.state.data?.status;
      return status === 'running' ? 1200 : false;
    },
  });
}

export function useLocalComics(params: LocalListParams) {
  return useQuery({
    queryKey: qk.localComics(params),
    queryFn: () => api.get<Paged<LocalComicCard>>('/local/comics', { ...params }),
    staleTime: 30_000,
  });
}

export function useLocalComic(id: number | null) {
  return useQuery({
    queryKey: qk.localComic(id),
    queryFn: () => api.get<LocalComicDetail>(`/local/comics/${id}`),
    enabled: !!id && Number.isFinite(id),
    staleTime: 30_000,
    retry: false,
  });
}

export function useLocalPages(id: number | null, chapter: string | null, enabled = true) {
  return useQuery({
    queryKey: qk.localPages(id, chapter),
    queryFn: () =>
      api.get<PagesResponse>(`/local/comics/${id}/pages`, chapter ? { chapter } : undefined),
    enabled: !!id && Number.isFinite(id) && enabled,
    staleTime: 5 * 60_000,
    retry: false,
  });
}

export function useRefreshLocalComic() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => api.post<LocalComicCard>(`/local/comics/${id}/refresh`),
    onSuccess: (_d, id) => {
      void qc.invalidateQueries({ queryKey: qk.localComic(id) });
      void qc.invalidateQueries({ queryKey: ['local', 'comics'] });
    },
  });
}

export function useDeleteLocalComic() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => api.del<void>(`/local/comics/${id}`),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['local', 'comics'] });
    },
  });
}

/* ================================ 书架 ================================ */

export function useLibrary(params: LibraryParams) {
  return useQuery({
    queryKey: qk.library(params),
    queryFn: () => api.get<Paged<LibraryItem>>('/library', { ...params }),
    staleTime: 20_000,
  });
}

export function useCategories() {
  return useQuery({
    queryKey: qk.categories,
    queryFn: () => api.get<{ categories: Category[] }>('/categories'),
    staleTime: 30_000,
  });
}

function invalidateLibrary(qc: QueryClient): void {
  void qc.invalidateQueries({ queryKey: ['library'] });
  void qc.invalidateQueries({ queryKey: qk.categories });
  void qc.invalidateQueries({ queryKey: ['comic'] });
}

export function useAddToLibrary() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { sourceKey: string; comicId: string; categoryId?: number | null; tags?: string[] }) =>
      api.post<unknown>('/library', body),
    onSuccess: () => invalidateLibrary(qc),
  });
}

export function useUpdateLibraryItem() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (vars: {
      id: number;
      categoryId?: number | null;
      tags?: string[];
      sortOrder?: number;
      title?: string;
    }) => {
      const { id, ...body } = vars;
      return api.patch<unknown>(`/library/${id}`, body);
    },
    onSuccess: () => invalidateLibrary(qc),
  });
}

export function useRemoveFromLibrary() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => api.del<void>(`/library/${id}`),
    onSuccess: () => invalidateLibrary(qc),
  });
}

export function useReorderLibrary() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { categoryId: number | null; ids: number[] }) =>
      api.post<unknown>('/library/reorder', body),
    onSuccess: () => invalidateLibrary(qc),
  });
}

export function useCreateCategory() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (name: string) => api.post<unknown>('/categories', { name }),
    onSuccess: () => invalidateLibrary(qc),
  });
}

export function useUpdateCategory() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (vars: { id: number; name?: string; sortOrder?: number }) => {
      const { id, ...body } = vars;
      return api.patch<unknown>(`/categories/${id}`, body);
    },
    onSuccess: () => invalidateLibrary(qc),
  });
}

export function useDeleteCategory() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (vars: { id: number; mode?: 'detach' | 'withItems' }) =>
      api.del<void>(`/categories/${vars.id}`, vars.mode ? { mode: vars.mode } : undefined),
    onSuccess: () => invalidateLibrary(qc),
  });
}

/* ============================== 进度 / 历史 ============================== */

export function useProgress(sourceKey: string | null, comicId: string | null) {
  return useQuery({
    queryKey: qk.progress(sourceKey ?? '', comicId ?? ''),
    queryFn: () => api.get<{ progress: ProgressInfo | null }>('/progress', { sourceKey, comicId }),
    enabled: !!sourceKey && !!comicId,
    staleTime: 10_000,
  });
}

export interface ProgressPayload {
  sourceKey: string;
  comicId: string;
  title?: string;
  subtitle?: string;
  cover?: string;
  chapterId?: string | null;
  chapterIndex?: number | null;
  page: number;
  totalPages?: number | null;
  markChapterRead?: boolean;
}

export function putProgress(payload: ProgressPayload): Promise<unknown> {
  return api.put<unknown>('/progress', payload);
}

export function useHistory(limit = 30) {
  return useQuery({
    queryKey: qk.history(limit),
    queryFn: () => api.get<{ items: HistoryItem[]; nextCursor: string | null }>('/history', { limit }),
    staleTime: 10_000,
  });
}

export function useDeleteHistory() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (vars: { sourceKey: string; comicId: string }) =>
      api.del<void>('/history', { sourceKey: vars.sourceKey, comicId: vars.comicId }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['history'] });
    },
  });
}

export function useClearHistory() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.del<void>('/history/all'),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['history'] });
    },
  });
}

/* ================================ 下载 ================================ */

export function useDownloads() {
  return useQuery({
    queryKey: qk.downloads,
    queryFn: () => api.get<{ tasks: DownloadTask[] }>('/downloads'),
    refetchInterval: 5000,
  });
}

export function useDownloadTask(id: number | null) {
  return useQuery({
    queryKey: qk.download(id),
    queryFn: () => api.get<DownloadTaskDetail>(`/downloads/${id}`),
    enabled: !!id,
    refetchInterval: (query) => {
      const status = query.state.data?.status;
      return status === 'running' || status === 'queued' ? 2000 : false;
    },
  });
}

export function useCreateDownload() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { sourceKey: string; comicId: string; chapters?: string[]; rootId?: string }) =>
      api.post<{ task: DownloadTask }>('/downloads', body),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: qk.downloads });
    },
  });
}

export type DownloadAction = 'pause' | 'resume' | 'retry' | 'cancel' | 'move-to-front';

export function useDownloadAction() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (vars: { id: number; action: DownloadAction }) =>
      api.post<{ task: DownloadTask }>(`/downloads/${vars.id}/${vars.action}`),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: qk.downloads });
      void qc.invalidateQueries({ queryKey: ['downloads'] });
    },
  });
}

export function useDeleteDownload() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => api.del<void>(`/downloads/${id}`),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['downloads'] });
    },
  });
}

/* ============================== 源 UI 应答 ============================== */

export function useSourceUiRespond() {
  return useMutation({
    mutationFn: (vars: { requestId: string; body: { value?: string; action?: number; canceled?: boolean } }) =>
      api.post<void>(`/source-ui/${encodeURIComponent(vars.requestId)}`, vars.body),
  });
}

/* ============================ 便捷失效工具 ============================ */

export function useInvalidateAll() {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries();
  };
}

export type { LocalChapter };
