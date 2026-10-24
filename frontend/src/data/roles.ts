/*
  The two kinds of login. The database calls a showroom account an "owner";
  everyone else calls them a Sales person.
*/
export type Role = 'owner' | 'admin'

export const roleLabel = (role: string) => (role === 'admin' ? 'Admin' : 'Sales person')

export const ROLE_LINES: Record<Role, string> = {
  owner: 'Presents to clients: the catalogue, Free Style boards, AI mockups and shares.',
  admin: 'Everything a Sales person can do, plus tiles, mockups, moodboards and logins.',
}
