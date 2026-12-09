const globalRoleLabels: Record<string, string> = {
  admin: 'Администратор',
  user: 'Пользователь'
};

const partnerRoleLabels: Record<string, string> = {
  partner_owner: 'Владелец организации',
  partner_admin: 'Администратор организации',
  partner_manager: 'Менеджер организации',
  partner_analyst: 'Аналитик организации',
  partner_viewer: 'Наблюдатель организации',
  partner_parking_viewer: 'Просматривать парковки (без камер)'
};

const accessScopeLabels: Record<string, string> = {
  none: 'Нет доступа',
  own: 'Свои',
  assigned: 'Назначенные',
  own_or_assigned: 'Свои и назначенные',
  partner_all: 'Вся организация',
  global_all: 'Все организации'
};

export function formatGlobalRole(role?: string) {
  return globalRoleLabels[role ?? ''] ?? role ?? '—';
}

export function formatPartnerRole(role?: string) {
  return partnerRoleLabels[role ?? ''] ?? role ?? '—';
}

export function formatAccessScope(scope?: string) {
  return accessScopeLabels[scope ?? ''] ?? scope ?? '—';
}
