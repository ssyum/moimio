/**
 * ReportsPage — thin wrapper around ReportsPanel.
 *
 * v0.50g: ReportsPanel does all the work (tiles + per-category roster
 * downloads). This page exists to keep the routing convention of one
 * page per sidebar section consistent.
 *
 * The v50c-1 placeholder is gone — Reports is a real feature now.
 */

import { useState } from 'react';
import { useI18n } from '../hooks/useI18n';
import NamecardGeneratorPanel from '../components/NamecardGeneratorPanel';
import ReportsPanel from '../components/ReportsPanel';

export default function ReportsPage({ eventId, eventName, phase, participantList }) {
  const { t } = useI18n();
  const [activeTab, setActiveTab] = useState('reports');

  return (
    <div className="mt-4">
      <div role="tablist" aria-label={t('namecards.section_tabs')}
        className="flex flex-wrap gap-2 border-b pb-2"
        style={{ borderColor: 'var(--card-border)' }}>
        {[
          { id: 'reports', label: t('nav.reports') },
          { id: 'namecards', label: t('namecards.title') },
        ].map(tab => (
          <button key={tab.id} type="button" role="tab" aria-selected={activeTab === tab.id}
            onClick={() => setActiveTab(tab.id)}
            className="text-sm font-semibold px-3 py-2 rounded-t-lg border-b-2"
            style={activeTab === tab.id
              ? { color: 'var(--io-accent)', borderColor: 'var(--io-accent)' }
              : { color: 'var(--text-muted)', borderColor: 'transparent' }}>
            {tab.label}
          </button>
        ))}
      </div>
      {activeTab === 'reports'
        ? <ReportsPanel eventId={eventId} eventName={eventName} phase={phase} />
        : <NamecardGeneratorPanel participantList={participantList} />}
    </div>
  );
}
