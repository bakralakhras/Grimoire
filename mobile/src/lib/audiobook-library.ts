import { hasContent, progressPercent } from '@/lib/library-presentation';
import { MobileBook } from '@/types/sanctum';

export type AudioFilter = 'all' | 'in_progress' | 'unstarted' | 'completed' | 'favorites';
export type AudioSort = 'recent' | 'title' | 'creator';
export const audioFilters: { value: AudioFilter; label: string }[] = [
  { value: 'all', label: 'All' }, { value: 'in_progress', label: 'In progress' },
  { value: 'unstarted', label: 'Not started' }, { value: 'completed', label: 'Finished' }, { value: 'favorites', label: 'Favorites' },
];
export const audioSorts: { value: AudioSort; label: string }[] = [
  { value: 'recent', label: 'Recently added' }, { value: 'title', label: 'Title A–Z' }, { value: 'creator', label: 'Author A–Z' },
];
export function isFinished(book: MobileBook) { return book.completed || book.status === 'completed'; }
export function hasStarted(book: MobileBook) {
  return book.status === 'in_progress' || book.positionMs > 0 || book.unitIndex > 0 || progressPercent(book) > 0;
}
export function selectAudiobooks(books: MobileBook[], { query = '', filter = 'all', sort = 'recent' }: {
  query?: string; filter?: AudioFilter; sort?: AudioSort;
} = {}) {
  const terms = query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  return books.filter(book => {
    if (book.kind !== 'audiobook' || book.status === 'archived') return false;
    const text = `${book.title} ${book.creator}`.toLocaleLowerCase();
    if (!terms.every(term => text.includes(term))) return false;
    if (filter === 'favorites') return book.favorite;
    if (filter === 'completed') return isFinished(book);
    if (filter === 'in_progress') return !isFinished(book) && hasStarted(book);
    if (filter === 'unstarted') return !isFinished(book) && !hasStarted(book);
    return true;
  }).sort((a, b) => {
    if (sort === 'title') return a.title.localeCompare(b.title) || a.id.localeCompare(b.id);
    if (sort === 'creator') return a.creator.localeCompare(b.creator) || a.title.localeCompare(b.title);
    return (b.updatedAt || '').localeCompare(a.updatedAt || '') || a.title.localeCompare(b.title);
  });
}
export function continueListening(books: MobileBook[]) {
  return selectAudiobooks(books, { filter: 'in_progress' }).filter(hasContent)
    .sort((a, b) => (b.lastPlayedAt || b.updatedAt).localeCompare(a.lastPlayedAt || a.updatedAt));
}
