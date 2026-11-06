import { safeFetchJson } from '../lib/utils';
import {
  buildStratifiedBatchChunks,
  chunkMaterialText,
  extractFilesFromDataTransfer,
  extractYouTubePlaylistUrls,
  extractYouTubeVideoIds,
  filterSupportedStudyFiles,
  parseUploadedFile,
  pickDirectoryFilesViaFileSystemAccess,
  renderScannedPdfPages,
  slicePdfPageRange,
  SUPPORTED_STUDY_EXTENSIONS,
  type ParsedSourceMaterial,
  type StratifiedSourceInput
} from '../lib/documentParser';

export {
  buildStratifiedBatchChunks,
  chunkMaterialText,
  extractFilesFromDataTransfer,
  extractYouTubePlaylistUrls,
  extractYouTubeVideoIds,
  filterSupportedStudyFiles,
  parseUploadedFile,
  pickDirectoryFilesViaFileSystemAccess,
  renderScannedPdfPages,
  slicePdfPageRange,
  SUPPORTED_STUDY_EXTENSIONS,
  type ParsedSourceMaterial,
  type StratifiedSourceInput
};

export interface WebpageReadResult {
  url: string;
  title: string;
  extractedText: string;
  charCount: number;
  youtubeVideoIds: string[];
}

export async function readWebpageUrl(url: string): Promise<WebpageReadResult> {
  const { ok, data, error } = await safeFetchJson<WebpageReadResult>('/api/read-webpage', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url })
  });
  if (!ok) {
    throw new Error(error || 'Failed to read webpage URL.');
  }
  return data;
}

export interface PlaylistResolveResult {
  playlistId: string;
  playlistTitle: string;
  videoIds: string[];
}

export async function resolveYouTubePlaylist(
  playlistInput: string
): Promise<PlaylistResolveResult> {
  const { ok, data, error } = await safeFetchJson<PlaylistResolveResult>('/api/youtube-playlist', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ playlistInput })
  });
  if (!ok) {
    throw new Error(error || 'Failed to resolve YouTube playlist.');
  }
  return data;
}
