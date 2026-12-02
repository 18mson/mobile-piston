'use client';

import type { ReactNode } from 'react';
import { BackIcon } from './ActionIcons';
import styles from './garageCustom.module.css';

export default function GarageHudHeader({
  headingId,
  eyebrow,
  title,
  number,
  role,
  backLabel = 'Kembali',
  onBack,
  actions,
}: {
  headingId: string;
  eyebrow: string;
  title: string;
  number: number;
  role: string;
  backLabel?: string;
  onBack: () => void;
  actions?: ReactNode;
}) {
  return (
    <div className={styles.hudTopLeft}>
      <div className="screen-heading-row">
        <button
          className="btn btn-quiet btn-icon-only"
          type="button"
          onClick={onBack}
          aria-label={backLabel}
          title={backLabel}
          data-nav
          data-gamepad-back
        >
          <BackIcon />
        </button>
        <div>
          <p className="eyebrow">{eyebrow}</p>
          <div className={styles.titleLine}>
            <h2 id={headingId}>{title}</h2>
            <span className="car-number">#{number}</span>
            <span className="car-stage-role">{role}</span>
          </div>
        </div>
        {actions}
      </div>
    </div>
  );
}
