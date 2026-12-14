import { describe, expect, it } from 'vitest';
import {
  EMPTY_COLUMN_FILTER_VALUE,
  filterParticipantsByColumns,
} from './participantColumnFilters';

describe('participant column filters', () => {
  const participants = [
    {
      id: 'one',
      first_name: 'Ada',
      last_name: 'Lovelace',
      registration_status: 'confirmed',
      custom_fields: { church: 'North Community' },
    },
    {
      id: 'two',
      first_name: 'Grace',
      last_name: 'Hopper',
      registration_status: 'confirmed',
      custom_fields: { church: 'South Community' },
    },
    {
      id: 'three',
      first_name: 'Katherine',
      last_name: 'Johnson',
      registration_status: 'pending',
      custom_fields: {},
    },
  ];

  it('combines selected values from separate columns with AND', () => {
    expect(filterParticipantsByColumns(
      participants,
      {
        status: ['confirmed'],
        cf_church: ['North Community'],
      },
      {},
    ).map(person => person.id)).toEqual(['one']);
  });

  it('supports selecting empty custom-field values', () => {
    expect(filterParticipantsByColumns(
      participants,
      { cf_church: [EMPTY_COLUMN_FILTER_VALUE] },
      {},
    ).map(person => person.id)).toEqual(['three']);
  });
});
