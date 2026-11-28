import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import ParticipantPortalPage from './ParticipantPortalPage';
import { participantPortal } from '../services/api';

vi.mock('../services/api', () => ({
  participantPortal: {
    requestCode: vi.fn(),
    verifyCode: vi.fn(),
    registrations: vi.fn(),
    updateRegistration: vi.fn(),
    cancelRegistration: vi.fn(),
  },
}));

vi.mock('../hooks/useI18n', () => {
  const t = (key) => key;
  return {
    useI18n: () => ({ t, lang: 'en' }),
    SUPPORTED_LANGS: [{ code: 'en', label: 'English' }],
  };
});

vi.mock('../components/ThemeToggle', () => ({ default: () => null }));

const record = (id, name, overrides = {}) => ({
  id,
  event: {
    id: `event-${id}`,
    name,
    start_date: '2026-11-28',
    location: 'Somewhere',
    is_archived: false,
    registration_open: true,
    enable_group_preferences: false,
  },
  participant: {
    first_name: 'Sam',
    last_name: 'Example',
    email: 'sam@example.com',
    gender: null,
    date_of_birth: null,
    phone: null,
    address: null,
    country: null,
    church_organisation: null,
    message: null,
    group_code: 'EXAMPLE-001',
    preferred_language: 'en',
    registration_status: 'pending',
    gdpr_consent: true,
    participant_number: 7,
    created_at: '2026-11-01T10:00:00Z',
  },
  field_configs: {},
  custom_fields: [],
  preference_requests: [],
  ...overrides,
});

function renderPage() {
  return render(
    <MemoryRouter>
      <ParticipantPortalPage />
    </MemoryRouter>,
  );
}

describe('ParticipantPortalPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sessionStorage.clear();
  });

  it('uses an emailed one-time code and shows all registrations for the email', async () => {
    const records = [record('one', 'First event'), record('two', 'Second event')];
    participantPortal.requestCode.mockResolvedValue({});
    participantPortal.verifyCode.mockResolvedValue({ access_token: 'participant-token' });
    participantPortal.registrations.mockResolvedValue(records);

    renderPage();
    fireEvent.change(screen.getByLabelText('common.email'), {
      target: { value: 'sam@example.com' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'participant_portal.send_code' }));

    expect(await screen.findByText('participant_portal.code_sent')).toBeInTheDocument();
    expect(participantPortal.requestCode).toHaveBeenCalledWith('sam@example.com', 'en');
    fireEvent.change(screen.getByLabelText('participant_portal.code_label'), {
      target: { value: '123456' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'participant_portal.continue' }));

    expect(await screen.findByText('First event')).toBeInTheDocument();
    expect(screen.getByText('Second event')).toBeInTheDocument();
    expect(participantPortal.registrations).toHaveBeenCalledWith('participant-token');
    expect(sessionStorage.getItem('moimio_participant_token')).toBe('participant-token');
  });

  it('saves editable fields while keeping name, email and status out of the editor', async () => {
    const initial = [record('one', 'First event', {
      field_configs: { message: true, group_code: true },
    })];
    const updated = [record('one', 'First event', {
      participant: { ...initial[0].participant, message: 'Vegetarian' },
    })];
    sessionStorage.setItem('moimio_participant_token', 'participant-token');
    participantPortal.registrations.mockResolvedValue(initial);
    participantPortal.updateRegistration.mockResolvedValue(updated);
    renderPage();

    fireEvent.click(await screen.findByRole('button', { name: 'common.edit' }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).queryByLabelText('register.first_name')).not.toBeInTheDocument();
    expect(within(dialog).queryByLabelText('register.last_name')).not.toBeInTheDocument();
    expect(within(dialog).queryByLabelText('common.email')).not.toBeInTheDocument();
    expect(within(dialog).queryByLabelText('status.pending')).not.toBeInTheDocument();
    expect(within(dialog).queryByLabelText('register.phone')).not.toBeInTheDocument();

    fireEvent.change(within(dialog).getByLabelText('register.message'), {
      target: { value: 'Vegetarian' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'common.save' }));

    await waitFor(() => {
      expect(participantPortal.updateRegistration).toHaveBeenCalledWith(
        'one',
        expect.objectContaining({ message: 'Vegetarian', group_code: 'EXAMPLE-001' }),
        'participant-token',
      );
    });
    expect(await screen.findByText('Vegetarian')).toBeInTheDocument();
  });

  it('keeps the edit button visible but disabled while registration is closed', async () => {
    sessionStorage.setItem('moimio_participant_token', 'participant-token');
    participantPortal.registrations.mockResolvedValue([
      record('one', 'First event', {
        event: {
          ...record('one', 'First event').event,
          registration_open: false,
        },
      }),
    ]);
    renderPage();

    const editButton = await screen.findByRole('button', { name: 'participant_portal.read_only' });
    expect(editButton).toBeDisabled();
    expect(editButton).toHaveAttribute(
      'title',
      'errors.participant_portal.registration_closed',
    );
    fireEvent.click(editButton);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('lets the participant confirm cancellation even after registration closes', async () => {
    const initial = [record('one', 'First event', {
      event: {
        ...record('one', 'First event').event,
        registration_open: false,
      },
    })];
    const cancelled = [record('one', 'First event', {
      event: initial[0].event,
      participant: {
        ...initial[0].participant,
        registration_status: 'cancelled',
      },
    })];
    sessionStorage.setItem('moimio_participant_token', 'participant-token');
    participantPortal.registrations.mockResolvedValue(initial);
    participantPortal.cancelRegistration.mockResolvedValue(cancelled);
    renderPage();

    fireEvent.click(await screen.findByRole('button', {
      name: 'participant_portal.cancel_registration',
    }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText(
      'participant_portal.cancel_confirmation_body',
    )).toBeInTheDocument();
    expect(participantPortal.cancelRegistration).not.toHaveBeenCalled();

    fireEvent.click(within(dialog).getByRole('button', {
      name: 'participant_portal.confirm_cancel',
    }));

    await waitFor(() => {
      expect(participantPortal.cancelRegistration).toHaveBeenCalledWith(
        'one',
        'participant-token',
      );
    });
    expect(await screen.findByText('participant_portal.cancelled_notice')).toBeInTheDocument();
    expect(screen.queryByRole('button', {
      name: 'participant_portal.cancel_registration',
    })).not.toBeInTheDocument();
    expect(screen.getByRole('button', {
      name: 'participant_portal.read_only',
    })).toBeDisabled();
  });
});
