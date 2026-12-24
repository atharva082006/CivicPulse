import type { UserRole } from '../types.ts';

export function getRoleSignupUiState(openRoleSignup: boolean, role: UserRole) {
  return {
    availableRoles: (openRoleSignup
      ? [
          { value: 'citizen', label: 'Citizen' },
          { value: 'officer', label: 'Officer' },
          { value: 'admin', label: 'Admin' },
        ]
      : [
          { value: 'citizen', label: 'Citizen' },
          { value: 'officer', label: 'Officer' },
        ]) as Array<{ value: UserRole; label: string }>,
    showOfficerCode: !openRoleSignup && role === 'officer',
  };
}
