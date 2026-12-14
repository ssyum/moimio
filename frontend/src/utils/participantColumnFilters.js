import { daysSinceRegistration } from './daysSinceRegistration';
import { ageOnEventDate } from './ageOnEventDate';

export const EMPTY_COLUMN_FILTER_VALUE = '__moimio_empty__';

export function getColumnFilterValue(participant, col, {
  eventStartDate,
  eventTimezone,
  counterToday,
  noteCounts,
}) {
  if (col.isCustom || col.cfId) {
    return participant.custom_fields?.[String(col.cfId)] ?? EMPTY_COLUMN_FILTER_VALUE;
  }
  switch (col.id) {
    case 'name': return `${participant.first_name} ${participant.last_name}`.trim();
    case 'participant_number': return participant.participant_number ?? EMPTY_COLUMN_FILTER_VALUE;
    case 'email': return participant.email || EMPTY_COLUMN_FILTER_VALUE;
    case 'group_code': return participant.group_code || EMPTY_COLUMN_FILTER_VALUE;
    case 'status': return participant.registration_status || EMPTY_COLUMN_FILTER_VALUE;
    case 'gender': return participant.gender || EMPTY_COLUMN_FILTER_VALUE;
    case 'date_of_birth': return participant.date_of_birth || EMPTY_COLUMN_FILTER_VALUE;
    case 'age':
      return ageOnEventDate(participant.date_of_birth, eventStartDate) ?? EMPTY_COLUMN_FILTER_VALUE;
    case 'phone': return participant.phone || EMPTY_COLUMN_FILTER_VALUE;
    case 'address': return participant.address || EMPTY_COLUMN_FILTER_VALUE;
    case 'country': return participant.country || EMPTY_COLUMN_FILTER_VALUE;
    case 'church_organisation': return participant.church_organisation || EMPTY_COLUMN_FILTER_VALUE;
    case 'message': return participant.message || EMPTY_COLUMN_FILTER_VALUE;
    case 'registered_at': return participant.created_at || EMPTY_COLUMN_FILTER_VALUE;
    case 'days_since_registration':
      return daysSinceRegistration(participant.created_at, eventTimezone, counterToday)
        ?? EMPTY_COLUMN_FILTER_VALUE;
    case 'checked_in': return participant.checked_in ? 'true' : 'false';
    case 'notes': return noteCounts?.[`participant:${participant.id}`] || 0;
    default: return EMPTY_COLUMN_FILTER_VALUE;
  }
}

export function filterParticipantsByColumns(participants, columnFilters, options) {
  return Object.entries(columnFilters).reduce((filtered, [columnId, selectedValues]) => {
    const selected = new Set(selectedValues.map(String));
    const column = columnId.startsWith('cf_')
      ? { id: columnId, cfId: columnId.slice(3), isCustom: true }
      : { id: columnId };
    return filtered.filter(participant => selected.has(
      String(getColumnFilterValue(participant, column, options)),
    ));
  }, participants);
}
