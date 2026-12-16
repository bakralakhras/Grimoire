import { MobileBook } from '@/types/sanctum';

export function hasContent(book: MobileBook) {
  if (book.kind === 'audiobook') return book.audioTracks.some(track => Boolean(track.uri));
  if (book.kind === 'manhwa') return Boolean(book.panelChapters?.some(chapter => chapter.uri));
  return Boolean(book.mediaUri || book.publicationAsset);
}

export function progressPercent(book: MobileBook) {
  const value = book.overallFraction ?? book.fraction ?? 0;
  return Number.isFinite(value) ? Math.round(Math.max(0, Math.min(1, value)) * 100) : 0;
}

export function progressLabel(book: MobileBook) {
  if (book.completed || book.status === 'completed') return 'Completed';
  const percent = progressPercent(book);
  if (percent > 0 || book.status === 'in_progress') return percent > 0 ? `${percent}% ${book.kind === 'audiobook' ? 'listened' : 'read'}` : 'In progress';
  return 'Not started';
}

export function availabilityLabel(book: MobileBook) {
  if (!hasContent(book)) return 'Waiting for desktop';
  return book.kind === 'audiobook' ? 'Ready to listen' : 'Ready to read';
}
