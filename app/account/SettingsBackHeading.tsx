import { ChevronLeft } from 'lucide-react';

/** A settings sub-screen's heading: back to the index, then the page title. */
export function SettingsBackHeading({ title, onBack }: { title: string; onBack: () => void }) {
  return (
    <div className="page-heading settings-heading">
      <button className="settings-back" aria-label="설정 목록으로 돌아가기" onClick={onBack}>
        <ChevronLeft size={22} aria-hidden="true" />
      </button>
      <h1>{title}</h1>
    </div>
  );
}
