import type { CSSProperties } from 'react';

const icons = import.meta.glob<string>('./glyphs/*.svg', {
  eager: true,
  import: 'default',
  query: '?url'
});

export type IconName =
  | 'layout-grid' | 'map-pin' | 'chart-no-axes-column' | 'bookmark' | 'layers' | 'file-archive'
  | 'layout-dashboard' | 'video' | 'panels-top-left' | 'chart-no-axes-combined'
  | 'database' | 'users' | 'building' | 'panel-left' | 'sun' | 'moon'
  | 'menu' | 'chevron-down' | 'chevron-up' | 'search' | 'arrow-up-right'
  | 'arrow-right' | 'chevron-left' | 'chevron-right' | 'plus' | 'minus' | 'x'
  | 'columns' | 'circle-check' | 'circle-minus' | 'trash' | 'log-out' | 'download' | 'image' | 'image-annotated' | 'refresh'
  | 'list' | 'message-square-check';

export function UiIcon({ name }: { name: IconName }) {
  return (
    <span
      className="ui-icon"
      aria-hidden="true"
      style={{ '--icon-url': `url("${icons[`./glyphs/${name}.svg`]}")` } as CSSProperties}
    />
  );
}
