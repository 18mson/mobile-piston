const WORLD_ANIMALS = [
  'Cheetah',
  'Komodo',
  'Jaguar',
  'Falcon',
  'Panther',
  'Serigala',
  'Harimau',
  'Elang',
  'Lynx',
  'Puma',
  'Bison',
  'Kangguru',
  'Flamingo',
  'Tapir',
  'Badak',
  'Gagak',
  'Mamba',
  'Cobra',
  'Panda',
  'Koala',
  'Beruang',
  'Rusa',
  'Banteng',
  'Kijang',
  'Rajawali',
  'Musang',
  'Landak',
  'Tupai',
];

const GUEST_NAME_STORAGE_KEY = 'mobile-piston.guest-name.v1';

function randomGuestName(): string {
  const animal = WORLD_ANIMALS[Math.floor(Math.random() * WORLD_ANIMALS.length)] ?? 'Cheetah';
  const suffix = Math.floor(1000 + Math.random() * 9000);
  return `${animal}${suffix}`;
}

export function loadOrCreateGuestName(): string {
  if (typeof window === 'undefined') return randomGuestName();
  try {
    const saved = window.localStorage.getItem(GUEST_NAME_STORAGE_KEY)?.trim() ?? '';
    if (saved && /\d{2,}$/.test(saved) && saved.length <= 24) {
      return saved;
    }
  } catch {
    // Ignore storage read errors and fall back to generating a fresh guest name.
  }
  const fresh = randomGuestName();
  try {
    window.localStorage.setItem(GUEST_NAME_STORAGE_KEY, fresh);
  } catch {
    // Ignore storage write errors.
  }
  return fresh;
}

export function getUserInitials(name: string): string {
  const clean = name.replace(/^@+/, '').trim();
  if (!clean) return 'MP';
  const parts = clean.split(/[\s_-]+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0] ?? ''}${parts[1][0] ?? ''}`.toUpperCase();
  }
  return clean.slice(0, 2).toUpperCase();
}
