import { useCallback, useEffect, useState } from 'react';
import { participantPortal } from '../services/api';
import { useI18n, SUPPORTED_LANGS } from '../hooks/useI18n';
import Wordmark from '../components/Wordmark';
import ThemeToggle from '../components/ThemeToggle';

const TOKEN_KEY = 'moimio_participant_token';

const OPTIONAL_FIELDS = [
  'gender',
  'date_of_birth',
  'phone',
  'address',
  'country',
  'church_organisation',
  'message',
  'group_code',
  'preferred_language',
];

const FIELD_LABELS = {
  gender: 'register.gender',
  date_of_birth: 'register.dob',
  phone: 'register.phone',
  address: 'register.address',
  country: 'register.country',
  church_organisation: 'register.church',
  message: 'register.message',
  group_code: 'checkin.group_code',
  preferred_language: 'participant_portal.language',
};

function displayValue(value, t) {
  if (value === null || value === undefined || value === '') return '—';
  if (typeof value === 'boolean') return value ? t('common.yes') : t('common.no');
  if (value === 'true' || value === 'yes') return t('common.yes');
  if (value === 'false' || value === 'no') return t('common.no');
  return String(value);
}

function Field({ label, children }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs mb-1" style={{ color: 'var(--text-subtle)' }}>{label}</dt>
      <dd className="text-sm break-words" style={{ color: 'var(--text-primary)' }}>{children}</dd>
    </div>
  );
}

function RegistrationCard({ record, token, onSaved, t, lang }) {
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [confirmingCancellation, setConfirmingCancellation] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [cancellationError, setCancellationError] = useState('');
  const event = record.event;
  const participant = record.participant;
  const statusKey = `status.${participant.registration_status}`;
  const isCancelled = participant.registration_status === 'cancelled';
  const canEdit = !event.is_archived && event.registration_open && !isCancelled;
  const optionalFields = OPTIONAL_FIELDS.filter(
    (key) => record.field_configs[key] || participant[key] !== null,
  );

  return (
    <article className="card-surface-solid rounded-card p-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-heading font-bold text-lg" style={{ color: 'var(--text-primary)' }}>
            {event.name}
          </h2>
          <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs" style={{ color: 'var(--text-muted)' }}>
            {event.start_date && <span>{t('participant_portal.event_date')}: {event.start_date}</span>}
            {event.location && <span>{event.location}</span>}
            <span className="font-semibold">{t(statusKey)}</span>
          </div>
        </div>
        <button
          type="button"
          disabled={!canEdit}
          title={!canEdit && !event.is_archived
            ? t('errors.participant_portal.registration_closed')
            : undefined}
          onClick={() => { setError(''); setEditing(true); }}
          className="shrink-0 rounded-card bg-steel-blue px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
        >
          {canEdit ? t('common.edit') : t('participant_portal.read_only')}
        </button>
      </div>

      <dl className="grid gap-4 sm:grid-cols-2">
        <Field label={t('register.first_name')}>{participant.first_name}</Field>
        <Field label={t('register.last_name')}>{participant.last_name}</Field>
        <Field label={t('common.email')}>{participant.email}</Field>
        <Field label={t('participant_portal.registered_on')}>
          {participant.created_at ? new Date(participant.created_at).toLocaleDateString(lang) : '—'}
        </Field>
        {optionalFields.map((key) => (
          <Field key={key} label={t(FIELD_LABELS[key])}>
            {displayValue(participant[key], t)}
          </Field>
        ))}
        <Field label={t('participant_portal.gdpr_consent')}>
          {displayValue(participant.gdpr_consent, t)}
        </Field>
        {participant.participant_number != null && (
          <Field label={t('participant_portal.participant_number')}>
            {participant.participant_number}
          </Field>
        )}
        {record.custom_fields.map((field) => (
          <Field key={field.id} label={field.label}>{displayValue(field.value, t)}</Field>
        ))}
      </dl>

      {(event.enable_group_preferences || record.preference_requests.length > 0) && (
        <section className="border-t pt-4" style={{ borderColor: 'var(--card-border)' }}>
          <h3 className="text-sm font-semibold mb-2" style={{ color: 'var(--text-primary)' }}>
            {t('participant_portal.group_preferences')}
          </h3>
          {record.preference_requests.length ? (
            <ul className="space-y-2 text-sm" style={{ color: 'var(--text-muted)' }}>
              {record.preference_requests.map((preference, index) => (
                <li key={`${preference.preferred_name}-${index}`}>
                  {[preference.preferred_name, preference.preferred_participant_number && `#${preference.preferred_participant_number}`, preference.preferred_details]
                    .filter(Boolean).join(' · ')}
                  {preference.resolved && ` (${t('participant_portal.preference_resolved')})`}
                </li>
              ))}
            </ul>
          ) : <p className="text-sm" style={{ color: 'var(--text-subtle)' }}>—</p>}
        </section>
      )}

      <section className="border-t pt-4" style={{ borderColor: 'var(--card-border)' }}>
        {isCancelled ? (
          <p role="status" className="text-sm font-semibold" style={{ color: 'var(--text-muted)' }}>
            {t('participant_portal.cancelled_notice')}
          </p>
        ) : event.is_archived ? (
          <p className="text-sm" style={{ color: 'var(--text-muted)' }}>
            {t('participant_portal.read_only')}
          </p>
        ) : (
          <button
            type="button"
            onClick={() => {
              setCancellationError('');
              setConfirmingCancellation(true);
            }}
            className="rounded-card bg-red-700 px-4 py-2 text-sm font-semibold text-white hover:bg-red-800"
          >
            {t('participant_portal.cancel_registration')}
          </button>
        )}
      </section>

      {editing && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <form
            role="dialog"
            aria-modal="true"
            aria-labelledby={`participant-edit-${record.id}`}
            className="card-surface-solid max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-card p-5"
            onSubmit={async (eventSubmit) => {
              eventSubmit.preventDefault();
              if (saving) return;
              setSaving(true);
              setError('');
              try {
                const formData = new FormData(eventSubmit.currentTarget);
                const changes = {};
                optionalFields.forEach((key) => {
                  const value = formData.get(key);
                  changes[key] = value === '' ? null : value;
                });
                changes.custom_fields = Object.fromEntries(
                  record.custom_fields.map((field) => [
                    field.id,
                    formData.get(`custom_${field.id}`) || null,
                  ]),
                );
                if (event.enable_group_preferences) {
                  const count = Number(formData.get('preference_count') || 0);
                  changes.preference_requests = Array.from({ length: count }, (_, index) => ({
                    preferred_name: formData.get(`preference_name_${index}`) || null,
                    preferred_participant_number: formData.get(`preference_number_${index}`)
                      ? Number(formData.get(`preference_number_${index}`)) : null,
                    preferred_details: formData.get(`preference_details_${index}`) || null,
                  }));
                }
                const updated = await participantPortal.updateRegistration(
                  record.id, changes, token,
                );
                onSaved(updated);
                setEditing(false);
              } catch (saveError) {
                setError(saveError.i18nKey ? t(saveError.i18nKey) : t('participant_portal.save_error'));
              } finally {
                setSaving(false);
              }
            }}
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <h3 id={`participant-edit-${record.id}`} className="font-heading font-bold text-lg" style={{ color: 'var(--text-primary)' }}>
                  {t('participant_portal.edit_title')}
                </h3>
                <p className="mt-1 text-xs" style={{ color: 'var(--text-subtle)' }}>
                  {t('participant_portal.locked_fields')}
                </p>
              </div>
              <button type="button" onClick={() => setEditing(false)} aria-label={t('common.close')}
                className="text-xl" style={{ color: 'var(--text-muted)' }}>×</button>
            </div>

            {error && <p role="alert" className="mt-3 text-sm text-alert">{error}</p>}

            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              {optionalFields.map((key) => (
                <label key={key} className="text-xs font-semibold" style={{ color: 'var(--text-muted)' }}>
                  {t(FIELD_LABELS[key])}
                  {key === 'gender' ? (
                    <select name={key} defaultValue={participant[key] || ''} className="mt-1 w-full rounded-card border border-card bg-transparent px-3 py-2 text-sm">
                      <option value="">—</option>
                      <option value="male">{t('register.gender.male')}</option>
                      <option value="female">{t('register.gender.female')}</option>
                    </select>
                  ) : key === 'preferred_language' ? (
                    <select name={key} defaultValue={participant[key] || lang} className="mt-1 w-full rounded-card border border-card bg-transparent px-3 py-2 text-sm">
                      {SUPPORTED_LANGS.map((language) => <option key={language.code} value={language.code}>{language.label}</option>)}
                    </select>
                  ) : key === 'date_of_birth' ? (
                    <input type="date" name={key} defaultValue={participant[key] || ''} className="mt-1 w-full rounded-card border border-card bg-transparent px-3 py-2 text-sm" />
                  ) : key === 'address' || key === 'message' ? (
                    <textarea name={key} defaultValue={participant[key] || ''} rows={2} className="mt-1 w-full rounded-card border border-card bg-transparent px-3 py-2 text-sm" />
                  ) : (
                    <input name={key} defaultValue={participant[key] || ''} className="mt-1 w-full rounded-card border border-card bg-transparent px-3 py-2 text-sm" />
                  )}
                </label>
              ))}

              {record.custom_fields.map((field) => (
                <label key={field.id} className="text-xs font-semibold" style={{ color: 'var(--text-muted)' }}>
                  {field.label}{field.is_required ? ' *' : ''}
                  {field.field_type === 'select' ? (
                    <select name={`custom_${field.id}`} defaultValue={field.value || ''} className="mt-1 w-full rounded-card border border-card bg-transparent px-3 py-2 text-sm">
                      <option value="">—</option>
                      {(field.options?.choices || []).map((choice) => <option key={choice} value={choice}>{choice}</option>)}
                    </select>
                  ) : field.field_type === 'boolean' ? (
                    <select name={`custom_${field.id}`} defaultValue={field.value || ''} className="mt-1 w-full rounded-card border border-card bg-transparent px-3 py-2 text-sm">
                      <option value="">—</option>
                      <option value="true">{t('common.yes')}</option>
                      <option value="false">{t('common.no')}</option>
                    </select>
                  ) : field.field_type === 'date' ? (
                    <input type="date" name={`custom_${field.id}`} defaultValue={field.value || ''} className="mt-1 w-full rounded-card border border-card bg-transparent px-3 py-2 text-sm" />
                  ) : (
                    <input
                      type={field.field_type === 'number' ? 'number' : 'text'}
                      name={`custom_${field.id}`}
                      defaultValue={field.value || ''}
                      className="mt-1 w-full rounded-card border border-card bg-transparent px-3 py-2 text-sm"
                    />
                  )}
                </label>
              ))}
            </div>

            {event.enable_group_preferences && (
              <PreferenceEditor preferences={record.preference_requests} t={t} />
            )}
            <div className="mt-5 flex justify-end gap-2">
              <button type="button" onClick={() => setEditing(false)} className="rounded-card px-4 py-2 text-sm">
                {t('common.cancel')}
              </button>
              <button type="submit" disabled={saving}
                className="rounded-card bg-steel-blue px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">
                {saving ? t('common.saving') : t('common.save')}
              </button>
            </div>
          </form>
        </div>
      )}

      {confirmingCancellation && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby={`participant-cancel-${record.id}`}
            className="card-surface-solid w-full max-w-md rounded-card p-5"
          >
            <h3
              id={`participant-cancel-${record.id}`}
              className="font-heading text-lg font-bold"
              style={{ color: 'var(--text-primary)' }}
            >
              {t('participant_portal.cancel_confirmation_title')}
            </h3>
            <p className="mt-2 text-sm" style={{ color: 'var(--text-muted)' }}>
              {t('participant_portal.cancel_confirmation_body')}
            </p>
            {cancellationError && (
              <p role="alert" className="mt-3 text-sm text-alert">{cancellationError}</p>
            )}
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                disabled={cancelling}
                onClick={() => setConfirmingCancellation(false)}
                className="rounded-card px-4 py-2 text-sm disabled:opacity-50"
              >
                {t('common.cancel')}
              </button>
              <button
                type="button"
                disabled={cancelling}
                onClick={async () => {
                  if (cancelling) return;
                  setCancelling(true);
                  setCancellationError('');
                  try {
                    const updated = await participantPortal.cancelRegistration(
                      record.id,
                      token,
                    );
                    onSaved(updated);
                    setConfirmingCancellation(false);
                  } catch (cancelError) {
                    setCancellationError(
                      cancelError.i18nKey
                        ? t(cancelError.i18nKey)
                        : t('participant_portal.cancel_error'),
                    );
                  } finally {
                    setCancelling(false);
                  }
                }}
                className="rounded-card bg-red-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
              >
                {cancelling ? t('common.loading') : t('participant_portal.confirm_cancel')}
              </button>
            </div>
          </section>
        </div>
      )}
    </article>
  );
}

function PreferenceEditor({ preferences, t }) {
  const [count, setCount] = useState(preferences.length);
  return (
    <section className="mt-4 border-t pt-4" style={{ borderColor: 'var(--card-border)' }}>
      <h4 className="mb-3 text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
        {t('participant_portal.group_preferences')}
      </h4>
      <input type="hidden" name="preference_count" value={count} />
      {Array.from({ length: count }, (_, index) => (
        <div key={index} className="mb-3 grid gap-2 rounded-card border border-card p-3 sm:grid-cols-3">
          <input name={`preference_name_${index}`} placeholder={t('participant_portal.preference_name')}
            defaultValue={preferences[index]?.preferred_name || ''} className="rounded-card border border-card bg-transparent px-3 py-2 text-sm" />
          <input name={`preference_number_${index}`} type="number" placeholder={t('participant_portal.preference_number')}
            defaultValue={preferences[index]?.preferred_participant_number || ''} className="rounded-card border border-card bg-transparent px-3 py-2 text-sm" />
          <input name={`preference_details_${index}`} placeholder={t('participant_portal.preference_details')}
            defaultValue={preferences[index]?.preferred_details || ''} className="rounded-card border border-card bg-transparent px-3 py-2 text-sm" />
        </div>
      ))}
      <div className="flex gap-2">
        <button type="button" onClick={() => setCount((value) => value + 1)}
          className="text-xs font-semibold text-steel-blue">{t('participant_portal.add_preference')}</button>
        {count > 0 && <button type="button" onClick={() => setCount((value) => value - 1)}
          className="text-xs" style={{ color: 'var(--text-muted)' }}>{t('participant_portal.remove_preference')}</button>}
      </div>
    </section>
  );
}

export default function ParticipantPortalPage() {
  const { t, lang } = useI18n();
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [token, setToken] = useState('');
  const [codeSent, setCodeSent] = useState(false);
  const [registrations, setRegistrations] = useState([]);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  const loadRegistrations = useCallback(async (sessionToken) => {
    setLoading(true);
    try {
      const data = await participantPortal.registrations(sessionToken);
      setRegistrations(data);
      if (data.length) setEmail(data[0].participant.email);
      setToken(sessionToken);
      setError('');
    } catch (loadError) {
      if (loadError.status === 401) {
        sessionStorage.removeItem(TOKEN_KEY);
        setToken('');
      } else {
        setError(t('participant_portal.load_error'));
      }
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    const stored = sessionStorage.getItem(TOKEN_KEY);
    if (stored) loadRegistrations(stored);
  }, [loadRegistrations]);

  const sendCode = async (event) => {
    event.preventDefault();
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await participantPortal.requestCode(email.trim(), lang);
      setCodeSent(true);
      setNotice(t('participant_portal.code_sent'));
    } catch (sendError) {
      setError(sendError.i18nKey ? t(sendError.i18nKey) : t('participant_portal.send_error'));
    } finally {
      setBusy(false);
    }
  };

  const verifyCode = async (event) => {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const result = await participantPortal.verifyCode(email.trim(), code.trim());
      sessionStorage.setItem(TOKEN_KEY, result.access_token);
      await loadRegistrations(result.access_token);
    } catch (verifyError) {
      setError(verifyError.i18nKey ? t(verifyError.i18nKey) : t('participant_portal.code_invalid'));
    } finally {
      setBusy(false);
    }
  };

  const signOut = () => {
    sessionStorage.removeItem(TOKEN_KEY);
    setToken('');
    setRegistrations([]);
    setCode('');
    setCodeSent(false);
    setNotice('');
  };

  const savedRegistrations = (updated) => setRegistrations(updated);

  return (
    <main className="min-h-screen p-4 sm:p-8" style={{ backgroundColor: 'var(--app-bg)' }}>
      <div className="fixed right-3 top-3">
        <ThemeToggle tone="inline" />
      </div>
      <div className="mx-auto w-full max-w-3xl">
        <header className="mb-8 text-center">
          <Wordmark size="lg" className="justify-center" />
        </header>

        {loading ? (
          <p className="text-center text-sm" style={{ color: 'var(--text-muted)' }}>{t('common.loading')}</p>
        ) : token ? (
          <section className="space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h1 className="font-heading text-2xl font-bold" style={{ color: 'var(--text-primary)' }}>
                  {t('participant_portal.title')}
                </h1>
                <p className="mt-1 text-sm" style={{ color: 'var(--text-muted)' }}>
                  {t('participant_portal.signed_in_as', { email })}
                </p>
              </div>
              <button type="button" onClick={signOut} className="text-sm underline" style={{ color: 'var(--text-muted)' }}>
                {t('participant_portal.sign_out')}
              </button>
            </div>
            {registrations.length ? registrations.map((record) => (
              <RegistrationCard key={record.id} record={record} token={token} onSaved={savedRegistrations} t={t} lang={lang} />
            )) : (
              <p className="card-surface-solid rounded-card p-5 text-sm" style={{ color: 'var(--text-muted)' }}>
                {t('participant_portal.no_registrations')}
              </p>
            )}
          </section>
        ) : (
          <section className="card-surface-solid mx-auto max-w-md rounded-card p-6">
            <h1 className="font-heading text-xl font-bold" style={{ color: 'var(--text-primary)' }}>
              {codeSent ? t('participant_portal.enter_code_title') : t('participant_portal.login_title')}
            </h1>
            <p className="mt-2 text-sm" style={{ color: 'var(--text-muted)' }}>
              {codeSent ? t('participant_portal.enter_code_description') : t('participant_portal.login_description')}
            </p>
            {notice && <p role="status" className="mt-4 text-sm" style={{ color: 'var(--success-color)' }}>{notice}</p>}
            {error && <p role="alert" className="mt-4 text-sm text-alert">{error}</p>}
            {codeSent ? (
              <form onSubmit={verifyCode} className="mt-4 space-y-3">
                <label className="block text-xs font-semibold" style={{ color: 'var(--text-muted)' }}>
                  {t('participant_portal.code_label')}
                  <input value={code} onChange={(event) => setCode(event.target.value)} inputMode="numeric"
                    autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} required
                    className="mt-1 w-full rounded-card border border-card bg-transparent px-3 py-2 text-base tracking-[0.3em]" />
                </label>
                <button type="submit" disabled={busy}
                  className="w-full rounded-card bg-steel-blue py-2.5 text-sm font-semibold text-white disabled:opacity-50">
                  {busy ? t('common.loading') : t('participant_portal.continue')}
                </button>
                <button type="button" onClick={() => { setCodeSent(false); setCode(''); setNotice(''); }}
                  className="w-full py-2 text-xs underline" style={{ color: 'var(--text-muted)' }}>
                  {t('participant_portal.change_email')}
                </button>
              </form>
            ) : (
              <form onSubmit={sendCode} className="mt-4 space-y-3">
                <label className="block text-xs font-semibold" style={{ color: 'var(--text-muted)' }}>
                  {t('common.email')}
                  <input type="email" value={email} onChange={(event) => setEmail(event.target.value)}
                    autoComplete="email" required
                    className="mt-1 w-full rounded-card border border-card bg-transparent px-3 py-2 text-sm" />
                </label>
                <button type="submit" disabled={busy}
                  className="w-full rounded-card bg-steel-blue py-2.5 text-sm font-semibold text-white disabled:opacity-50">
                  {busy ? t('common.loading') : t('participant_portal.send_code')}
                </button>
              </form>
            )}
          </section>
        )}
      </div>
    </main>
  );
}
