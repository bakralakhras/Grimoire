import { AudioFilter, AudioSort, hasStarted, isFinished } from '@/lib/audiobook-library';
import { hasContent } from '@/lib/library-presentation';
import { MediaKind, MobileBook } from '@/types/sanctum';

export type LibraryKind = 'all' | MediaKind;
export const libraryKinds: { value: LibraryKind; label: string }[] = [
  { value: 'all', label: 'All formats' },
  { value: 'book', label: 'Books & light novels' },
  { value: 'manhwa', label: 'Manhwa & manga' },
  { value: 'audiobook', label: 'Audiobooks' },
];
export function mediaKindLabel(kind: MediaKind) {
  return kind === 'audiobook' ? 'Audiobook' : kind === 'manhwa' ? 'Manhwa' : 'Book / novel';
}
export function hasLibraryStarted(book: MobileBook) {
  return hasStarted(book) || (book.kind === 'book' && Boolean(book.locationCfi));
}
export function selectLibrary(books: MobileBook[], { kind = 'all', query = '', filter = 'all', sort = 'recent' }: {
  kind?: LibraryKind; query?: string; filter?: AudioFilter; sort?: AudioSort;
} = {}) {
  const terms = query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  return books.filter(book => {
    if (book.status === 'archived' || (kind !== 'all' && book.kind !== kind)) return false;
    if (!terms.every(term => `${book.title} ${book.creator}`.toLocaleLowerCase().includes(term))) return false;
    if (filter === 'favorites') return book.favorite;
    if (filter === 'completed') return isFinished(book);
    if (filter === 'in_progress') return !isFinished(book) && hasLibraryStarted(book);
    if (filter === 'unstarted') return !isFinished(book) && !hasLibraryStarted(book);
    return true;
  }).sort((a, b) => {
    if (sort === 'title') return a.title.localeCompare(b.title) || a.id.localeCompare(b.id);
    if (sort === 'creator') return a.creator.localeCompare(b.creator) || a.title.localeCompare(b.title);
    return (b.updatedAt || '').localeCompare(a.updatedAt || '') || a.title.localeCompare(b.title);
  });
}
export function continueReading(books: MobileBook[]) {
  return selectLibrary(books, { filter: 'in_progress' })
    .filter(book => book.kind !== 'audiobook' && hasContent(book))
    .sort((a, b) => (b.lastPlayedAt || b.updatedAt).localeCompare(a.lastPlayedAt || a.updatedAt));
}
