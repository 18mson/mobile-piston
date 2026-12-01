import type { CarSpec } from '../game/types';
import styles from './garageCustom.module.css';

/** Displays the exact physics parameters used by simulation and collision calculations. */
export default function CarTechSpecs({ car }: { car: CarSpec }) {
  const s = car.stats;
  const rearGrip = s.rearGrip ?? 1;
  const driftBoost = s.driftBoost ?? 1;
  const slideAssist = s.slideAssist ?? 1;
  const recoverPenalty = s.recoverPenalty ?? 0.15;
  const recoverTime = s.recoverTime ?? 0.6;

  const rows: { label: string; value: string }[] = [
    { label: 'Berat', value: `${s.mass.toFixed(2)}x` },
    { label: 'Respons Belok', value: `${s.steerRate.toFixed(2)}` },
    { label: 'Grip / Belakang', value: `${s.grip.toFixed(2)} / ${rearGrip.toFixed(2)}` },
    { label: 'Boost Nitro', value: `+${s.nitroBoost} spd / +${s.nitroAcceleration} aks` },
    { label: 'Drift (Isi / Bantu)', value: `${driftBoost.toFixed(2)}x / ${Math.round(slideAssist * 100)}%` },
    { label: 'Penalti Salah', value: `-${Math.round(recoverPenalty * 100)}% (${recoverTime.toFixed(1)}d)` },
  ];

  return (
    <dl className={styles.techSpecs} aria-label={`Parameter fisika ${car.name}`}>
      {rows.map((row) => (
        <div key={row.label} className={styles.techSpecItem}>
          <dt>{row.label}</dt>
          <dd>{row.value}</dd>
        </div>
      ))}
    </dl>
  );
}
