export const PHOTO_WIDTHS = { thumb: 160, medium: 640, large: 1200 } as const;
export type PhotoSize = keyof typeof PHOTO_WIDTHS;

export function photoSrc(key: string, size: PhotoSize, resizing: boolean): string {
  const path = `/photos/${key.split('/').map(encodeURIComponent).join('/')}`;
  return resizing ? `/cdn-cgi/image/width=${PHOTO_WIDTHS[size]},fit=scale-down,format=auto,onerror=redirect${path}` : path;
}

export function photoForColor<T extends { color: string }>(photos: T[], color: string): T | undefined {
  const want = color.trim().toLowerCase();
  if (!want) return photos[0];
  return photos.find((p) => p.color.toLowerCase() === want) ?? photos.find((p) => p.color.trim() === '') ?? photos[0];
}
