import {
  buildStratifiedBatchChunks,
  chunkMaterialText,
  extractFilesFromDataTransfer,
  extractYouTubePlaylistUrls,
  extractYouTubeVideoIds,
  filterSupportedStudyFiles,
  parseUploadedFile,
  pickDirectoryFilesViaFileSystemAccess,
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
  const resp = await fetch('/api/read-webpage', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url })
  });
  const data = await resp.json();
  if (!resp.ok) {
    throw new Error(data.error || 'Failed to read webpage URL.');
  }
  return data as WebpageReadResult;
}

export interface PlaylistResolveResult {
  playlistId: string;
  playlistTitle: string;
  videoIds: string[];
}

export async function resolveYouTubePlaylist(
  playlistInput: string
): Promise<PlaylistResolveResult> {
  const resp = await fetch('/api/youtube-playlist', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ playlistInput })
  });
  const data = await resp.json();
  if (!resp.ok) {
    throw new Error(data.error || 'Failed to resolve YouTube playlist.');
  }
  return data as PlaylistResolveResult;
}
