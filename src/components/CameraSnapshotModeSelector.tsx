import type { CameraSnapshotMode } from '@/api/cameras';
import { UiIcon, type IconName } from './UiIcon';

export const CAMERA_SNAPSHOT_MODE_CONTENT: Record<
  CameraSnapshotMode,
  { label: string; title: string; description: string }
> = {
  annotated: {
    label: 'С разметкой',
    title: 'С разметкой',
    description: 'Последняя визуализация распознавания'
  },
  detection: {
    label: 'Последнее распознавание',
    title: 'Последнее распознавание',
    description: 'Кадр, сохранённый в момент последней детекции'
  },
  latest: {
    label: 'Последний снимок',
    title: 'Последний снимок',
    description: 'Свежий кадр из видеопотока'
  }
};

const CAMERA_SNAPSHOT_MODE_ORDER: CameraSnapshotMode[] = [
  'annotated',
  'detection',
  'latest'
];

export type CameraSnapshotAccess = {
  canViewStoredSnapshots: boolean;
  canViewLiveSnapshot: boolean;
};

export function canViewCameraSnapshotMode(
  mode: CameraSnapshotMode,
  access: CameraSnapshotAccess
) {
  return mode === 'latest'
    ? access.canViewLiveSnapshot
    : access.canViewStoredSnapshots;
}

export function availableCameraSnapshotModes(access: CameraSnapshotAccess) {
  return CAMERA_SNAPSHOT_MODE_ORDER.filter(mode => canViewCameraSnapshotMode(mode, access));
}

export function defaultCameraSnapshotMode(access: CameraSnapshotAccess): CameraSnapshotMode {
  return availableCameraSnapshotModes(access)[0] ?? 'latest';
}

type CameraSnapshotModeSelectorProps = {
  value: CameraSnapshotMode | undefined;
  canViewStoredSnapshots: boolean;
  canViewLiveSnapshot: boolean;
  onChange: (mode: CameraSnapshotMode) => void;
  ariaLabel?: string;
  presentation?: 'labels' | 'icons';
};

const iconOrder: CameraSnapshotMode[] = ['latest', 'annotated', 'detection'];
const modeIcons: Record<CameraSnapshotMode, IconName> = { latest: 'video', annotated: 'image-annotated', detection: 'image' };
const modeTitles = { latest: 'Live — свежий кадр', annotated: 'Снимок с разметкой', detection: 'Снимок без разметки' };

export function CameraSnapshotModeSelector({
  value,
  canViewStoredSnapshots,
  canViewLiveSnapshot,
  onChange,
  ariaLabel = 'Режим просмотра кадра', presentation = 'labels'
}: CameraSnapshotModeSelectorProps) {
  const allowed = availableCameraSnapshotModes({
    canViewStoredSnapshots,
    canViewLiveSnapshot
  });
  const compact = presentation === 'icons';
  const modes = compact ? iconOrder.filter(mode => allowed.includes(mode)) : allowed;

  if (modes.length === 0) return null;

  return (
    <div
      className={`snapshot-mode-toggle ${modes.length === 3 ? 'three-options' : ''}${compact ? ' compact' : ''}`}
      role="group"
      aria-label={ariaLabel}
    >
      {modes.map(mode => {
        const content = CAMERA_SNAPSHOT_MODE_CONTENT[mode];
        return (
          <button
            key={mode}
            type="button"
            aria-pressed={value === mode}
            className={`snapshot-mode-option ${value === mode ? 'active' : ''}`}
            title={compact ? modeTitles[mode] : content.label}
            aria-label={compact ? modeTitles[mode] : content.label}
            onClick={() => onChange(mode)}
          >
            {compact ? <UiIcon name={modeIcons[mode]} /> : content.label}
          </button>
        );
      })}
    </div>
  );
}
