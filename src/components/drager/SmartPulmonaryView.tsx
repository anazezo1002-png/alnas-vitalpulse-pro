/**
 * Dräger Smart Pulmonary View® — Live Vector Lung Mechanics Visualizer.
 * Dynamically reflects Lung Compliance (alveolar wall thickness / stiffness),
 * Airway Resistance (bronchial lumen narrowing), and Spontaneous Diaphragmatic Activity.
 */
import React from 'react';
import type { DragerSkin, PatientProfileId } from '../../types/monitor';
import type { VentTelemetry } from '../../engine/ventilator';

interface SmartPulmonaryViewProps {
  tel: VentTelemetry;
  profile: PatientProfileId;
  skin: DragerSkin;
  isDarkTheme: boolean;
}

export const SmartPulmonaryView: React.FC<SmartPulmonaryViewProps> = ({
  tel,
  profile,
  skin,
  isDarkTheme,
}) => {
  const useDark = skin === 'classic_blue' || (skin === 'v800_white_blue' && isDarkTheme);
  const normC = profile === 'infant' ? 5.8 : profile === 'pediatric' ? 22 : 60;
  const normR = profile === 'infant' ? 28 : profile === 'pediatric' ? 14 : 7;

  // Stiff lung (low Cdyn) -> thicker outer wall & amber/red warning contour
  const cRatio = tel.compliance / normC;
  const lungWallWidth = cRatio < 0.55 ? 5.2 : cRatio < 0.8 ? 3.5 : 2.1;
  const lungColor =
    cRatio < 0.55 ? '#DC2626' : cRatio < 0.8 ? '#D97706' : useDark ? '#38BDF8' : '#2B508E';

  // High airway resistance -> narrowed bronchial lumen & amber/red airway stroke
  const rRatio = tel.resistance / normR;
  const airwayStroke = rRatio > 2.2 ? 9.5 : rRatio > 1.5 ? 7 : 4.5;
  const airwayColor = rRatio > 2.0 ? '#E97600' : useDark ? '#58A6FF' : '#0B88C3';

  const hasSpontaneous = tel.rrSpontaneous > 0;
  const isPicu = profile !== 'adult';

  return (
    <div
      className={`flex h-full flex-col justify-between rounded-md border p-3 ${
        useDark
          ? 'border-[#204266] bg-[#0B2036] text-[#EAF3FC]'
          : 'border-[#D4E2EE] bg-white text-[#17304A]'
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-[13px] font-extrabold">Smart Pulmonary View</span>
        <span
          className={`rounded px-1.5 py-0.5 text-[11px] font-bold ${
            isPicu
              ? 'bg-[var(--vp-picu-bg)] text-[var(--alnas-purple)]'
              : useDark
              ? 'bg-[#0B88C3]/25 text-[#7DD3FC]'
              : 'bg-[#0B88C3]/12 text-[#0B6A9B]'
          }`}
        >
          {profile === 'infant' ? 'Babylog PICU' : 'Dräger Live'}
        </span>
      </div>

      <div className="my-2 flex flex-1 flex-col items-center justify-center gap-3">
        <svg
          width="156"
          height="156"
          viewBox="0 0 140 140"
          role="img"
          aria-label={`Smart Pulmonary View: Compliance ${tel.compliance}, Resistance ${tel.resistance}`}
          className="shrink-0"
        >
          {/* Trachea & Main Bronchi — thickens inward when Resistance (R) is elevated */}
          <path
            d="M70 10 V52 M70 50 L50 66 M70 50 L90 66"
            stroke={airwayColor}
            strokeWidth={airwayStroke}
            strokeLinecap="round"
            fill="none"
          />
          <path
            d="M70 12 V51 M70 50 L51 65 M70 50 L89 65"
            stroke={useDark ? '#08192B' : '#FFFFFF'}
            strokeWidth={Math.max(1.5, 4.2 - Math.min(2.6, (rRatio - 1) * 1.4))}
            strokeLinecap="round"
            fill="none"
          />

          {/* Left Lung */}
          <path
            d="M62 48 C38 48 18 72 20 104 C22 120 40 122 58 114 C64 111 64 60 62 48Z"
            fill={useDark ? 'rgba(56, 189, 248, 0.14)' : 'rgba(43, 80, 142, 0.12)'}
            stroke={lungColor}
            strokeWidth={lungWallWidth}
          />
          {/* Right Lung */}
          <path
            d="M78 48 C102 48 122 72 120 104 C118 120 100 122 82 114 C76 111 76 60 78 48Z"
            fill={useDark ? 'rgba(56, 189, 248, 0.14)' : 'rgba(43, 80, 142, 0.12)'}
            stroke={lungColor}
            strokeWidth={lungWallWidth}
          />

          {/* Diaphragm — lights up in Dräger Ochre/Orange when patient triggers spontaneously */}
          <path
            d="M24 126 Q70 112 116 126"
            stroke={hasSpontaneous ? '#D97706' : useDark ? '#3B5C7D' : '#94A3B8'}
            strokeWidth={hasSpontaneous ? 3.5 : 2}
            strokeDasharray={hasSpontaneous ? 'none' : '5 3'}
            fill="none"
          />
          <text
            x="70"
            y="137"
            textAnchor="middle"
            fill={hasSpontaneous ? '#D97706' : useDark ? '#8AAACA' : '#58718C'}
            fontSize="9.5"
            fontWeight="700"
          >
            {hasSpontaneous ? `SPON TRIGGER (${tel.rrSpontaneous}/min)` : 'MANDATORY CONTROL'}
          </text>
        </svg>

        <div className="grid w-full grid-cols-2 gap-2 text-[12px]">
          <div className={`rounded border p-2 ${useDark ? 'border-[#1F3E60] bg-[#08192B]' : 'border-[#DCE7F2] bg-[#F7FAFD]'}`}>
            <div className="font-semibold opacity-75">Compliance</div>
            <div className="vp-num text-lg font-extrabold" style={{ color: lungColor }}>
              {tel.compliance}
            </div>
            <div className="text-[11px] font-semibold opacity-75">mL/mbar</div>
          </div>
          <div className={`rounded border p-2 ${useDark ? 'border-[#1F3E60] bg-[#08192B]' : 'border-[#DCE7F2] bg-[#F7FAFD]'}`}>
            <div className="font-semibold opacity-75">Resistance</div>
            <div className="vp-num text-lg font-extrabold" style={{ color: airwayColor }}>
              {tel.resistance}
            </div>
            <div className="text-[11px] font-semibold opacity-75">mbar/L/s</div>
          </div>
        </div>
      </div>

      {/* Driving Pressure & VT/kg Guardrail Footer */}
      <div className="grid grid-cols-2 gap-1.5 text-[12px]">
        <div
          className={`flex items-center justify-between rounded border px-2 py-1 font-bold ${
            tel.drivingPressure >= 15
              ? 'border-[#DC2626]/50 bg-[#DC2626]/12 text-[#DC2626]'
              : useDark
              ? 'border-[#1F3E60] bg-[#08192B] text-[#CFE3F7]'
              : 'border-[#DCE7F2] bg-[#F4F8FC] text-[#1E3B5A]'
          }`}
        >
          <span>ΔP</span>
          <span className="vp-num">{tel.drivingPressure} mbar</span>
        </div>
        <div
          className={`flex items-center justify-between rounded border px-2 py-1 font-bold ${
            tel.vtPerKg > 8.5
              ? 'border-[#D97706]/50 bg-[#D97706]/12 text-[#B45309]'
              : useDark
              ? 'border-[#1F3E60] bg-[#08192B] text-[#CFE3F7]'
              : 'border-[#DCE7F2] bg-[#F4F8FC] text-[#1E3B5A]'
          }`}
        >
          <span>VT/kg</span>
          <span className="vp-num">{tel.vtPerKg} mL</span>
        </div>
      </div>
    </div>
  );
};
