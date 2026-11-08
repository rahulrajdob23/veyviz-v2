import React, { useState, useRef, useEffect, useMemo } from 'react';
import {
  Play,
  Pause,
  SkipBack,
  SkipForward,
  Maximize2,
  Minimize2,
  Search,
  Calendar,
  Clock,
  ShieldAlert,
  CheckCircle2,
  Video,
  Radio,
  ExternalLink,
  Download,
  Trash2,
  ChevronRight,
  Layers,
  ZoomIn,
  ZoomOut,
  X,
  Camera,
  MapPin,
  Cpu,
  FileVideo,
  Sparkles,
  Building2,
  Move,
  ArrowLeft,
  LayoutGrid,
  List,
  Film
} from 'lucide-react';

// --- SPATIAL HIERARCHY: SITE -> FLOOR -> ZONE -> CAMERA ---
const SPATIAL_HIERARCHY = [
  {
    siteId: 'SITE-KOCHI-01',
    siteName: 'Kochi Logistics Hub',
    floors: [
      {
        floorId: 'FL-G0',
        floorName: 'Floor 0 · Ground Yard & Perimeter',
        zones: [
          {
            zoneId: 'ZN-NORTH-GATE',
            zoneName: 'Zone A1 · North Perimeter Fence',
            cameras: [
              { cameraId: 'CAM-NORTH-01', cameraName: 'North Gate Perimeter PTZ' },
              { cameraId: 'CAM-GATE-ANPR', cameraName: 'South Exit Weighbridge ANPR' }
            ]
          },
          {
            zoneId: 'ZN-BAY-04',
            zoneName: 'Zone B2 · High-Value Freight Bay',
            cameras: [
              { cameraId: 'CAM-DOCK-04', cameraName: 'Loading Bay 04 Overhead' }
            ]
          }
        ]
      },
      {
        floorId: 'FL-M1',
        floorName: 'Floor 1 · Mezzanine Cold Storage',
        zones: [
          {
            zoneId: 'ZN-COLD-01',
            zoneName: 'Zone M1 · Pharma Vault Corridor',
            cameras: [
              { cameraId: 'CAM-PHARMA-02', cameraName: 'Pharma Chiller Airlock Cam' }
            ]
          }
        ]
      }
    ]
  },
  {
    siteId: 'SITE-MUM-DC',
    siteName: 'Mumbai FinTech Data Center',
    floors: [
      {
        floorId: 'FL-B2',
        floorName: 'Basement L2 · Server Vaults',
        zones: [
          {
            zoneId: 'ZN-CAGE-04',
            zoneName: 'Zone C4 · Biometric Airlock',
            cameras: [
              { cameraId: 'CAM-VAULT-02', cameraName: 'Server Vault Corridor B' }
            ]
          }
        ]
      },
      {
        floorId: 'FL-R1',
        floorName: 'Floor 2 · Hazmat & Power Plant',
        zones: [
          {
            zoneId: 'ZN-THERM-03',
            zoneName: 'Zone T3 · Battery & UPS Room',
            cameras: [
              { cameraId: 'CAM-HAZMAT-01', cameraName: 'Thermal Tank & UPS Bay West' }
            ]
          }
        ]
      }
    ]
  }
];

// --- SEVERITY STYLING ---
const SEVERITY_CONFIG = {
  CRITICAL: {
    label: 'Critical',
    barColor: 'bg-red-500',
    ringColor: 'ring-red-400',
    badge: 'bg-red-500/15 text-red-300 border-red-500/30',
    text: 'text-red-400'
  },
  HIGH: {
    label: 'High',
    barColor: 'bg-orange-500',
    ringColor: 'ring-orange-400',
    badge: 'bg-orange-500/15 text-orange-300 border-orange-500/30',
    text: 'text-orange-400'
  },
  MEDIUM: {
    label: 'Medium',
    barColor: 'bg-amber-400',
    ringColor: 'ring-amber-300',
    badge: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
    text: 'text-amber-300'
  },
  LOW: {
    label: 'Low',
    barColor: 'bg-sky-400',
    ringColor: 'ring-sky-300',
    badge: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
    text: 'text-sky-300'
  }
};

// --- MULTIPLE RECORDINGS PER CAMERA (BOTH 24/7 CONTINUOUS & AI EVENT CLIPS ON THE SAME CAMERA) ---
const INITIAL_RECORDINGS = [
  // === CAMERA 1: CAM-NORTH-01 (Has 4 recordings: 2 Continuous Streams + 2 Standalone AI Event Clips) ===
  {
    id: 'REC-2026-901A',
    title: 'Full Day Continuous Recording',
    siteId: 'SITE-KOCHI-01',
    siteName: 'Kochi Logistics Hub',
    floorId: 'FL-G0',
    floorName: 'Floor 0 · Ground Yard & Perimeter',
    zoneId: 'ZN-NORTH-GATE',
    zoneName: 'Zone A1 · North Perimeter Fence',
    cameraId: 'CAM-NORTH-01',
    cameraName: 'North Gate Perimeter PTZ',
    recordingDate: '2026-11-06',
    timeSlotLabel: '00:00:00 – 24:00:00',
    recordingType: 'CONTINUOUS',
    startTime: '2026-11-06T00:00:00Z',
    endTime: '2026-11-06T23:59:59Z',
    durationSec: 86400,
    sizeLabel: '28.4 GB',
    resolution: '4K UHD · 30 FPS',
    linkedAlertId: null,
    sceneGradient: 'from-slate-900 via-indigo-950 to-slate-950',
    timelineMarkers: [
      {
        id: 'MRK-100',
        alertId: 'ALT-2026-8810',
        offsetSec: 8100, // 02:15:00
        durationSec: 600,
        occurredAt: '02:15:00',
        eventType: 'Night Shift Fence Intrusion',
        aiModel: 'Veyviz-PerimNet v4.2',
        confidence: 95.1,
        severity: 'CRITICAL',
        status: 'RESOLVED',
        ptsOffsetMs: 8100000,
        bbox: { x: 20, y: 38, w: 16, h: 36, label: 'Intruder [95%]' },
        description: 'Movement detected along North Gate fence sector 2 during night shift.'
      },
      {
        id: 'MRK-101',
        alertId: 'ALT-2026-8841',
        offsetSec: 29220, // 08:07:00
        durationSec: 450,
        occurredAt: '08:07:00',
        eventType: 'Perimeter Intrusion Detected',
        aiModel: 'Veyviz-PerimNet v4.2',
        confidence: 96.4,
        severity: 'CRITICAL',
        status: 'NEW',
        ptsOffsetMs: 29220120,
        bbox: { x: 24, y: 36, w: 18, h: 38, label: 'Person [96%]' },
        description: 'Unauthorized individual climbed North Gate fence line during restricted shift window.'
      },
      {
        id: 'MRK-102',
        alertId: 'ALT-2026-8845',
        offsetSec: 30110, // 08:21:50
        durationSec: 540,
        occurredAt: '08:21:50',
        eventType: 'Unregistered Vehicle Loitering',
        aiModel: 'Veyviz-ANPR + Track v3.8',
        confidence: 91.2,
        severity: 'HIGH',
        status: 'ACKNOWLEDGED',
        ptsOffsetMs: 30110400,
        plateNumber: 'KL-07-DE-4921',
        bbox: { x: 52, y: 42, w: 28, h: 26, label: 'SUV · KL-07-DE-4921 [91%]' },
        description: 'White SUV stationary outside gate bollards exceeding 180s threshold.'
      },
      {
        id: 'MRK-103',
        alertId: 'ALT-2026-8852',
        offsetSec: 51490, // 14:18:10
        durationSec: 420,
        occurredAt: '14:18:10',
        eventType: 'PPE Missing (High-Vis Vest)',
        aiModel: 'Veyviz-SafetyGuard v2.9',
        confidence: 88.7,
        severity: 'MEDIUM',
        status: 'NEW',
        ptsOffsetMs: 51490050,
        bbox: { x: 38, y: 48, w: 14, h: 34, label: 'Worker No-Vest [89%]' },
        description: 'Yard operator entered active loading apron without mandatory reflective vest.'
      },
      {
        id: 'MRK-104',
        alertId: 'ALT-2026-8860',
        offsetSec: 74520, // 20:42:00
        durationSec: 480,
        occurredAt: '20:42:00',
        eventType: 'Tailgating at Security Barrier',
        aiModel: 'Veyviz-AccessAI v3.1',
        confidence: 94.1,
        severity: 'CRITICAL',
        status: 'ESCALATED',
        ptsOffsetMs: 74520000,
        bbox: { x: 60, y: 32, w: 22, h: 40, label: 'Tailgate Event [94%]' },
        description: 'Two vehicles passed boom barrier on a single RFID badge authentication.'
      }
    ]
  },
  {
    id: 'REC-2026-901B',
    title: 'AI Clip · Perimeter Intrusion (08:07)',
    siteId: 'SITE-KOCHI-01',
    siteName: 'Kochi Logistics Hub',
    floorId: 'FL-G0',
    floorName: 'Floor 0 · Ground Yard & Perimeter',
    zoneId: 'ZN-NORTH-GATE',
    zoneName: 'Zone A1 · North Perimeter Fence',
    cameraId: 'CAM-NORTH-01',
    cameraName: 'North Gate Perimeter PTZ',
    recordingDate: '2026-11-06',
    timeSlotLabel: '08:06:45 – 08:07:45',
    recordingType: 'AI_EVENT_CLIP',
    startTime: '2026-11-06T08:06:45Z',
    endTime: '2026-11-06T08:07:45Z',
    durationSec: 60,
    sizeLabel: '48 MB',
    resolution: '4K UHD · 30 FPS',
    linkedAlertId: 'ALT-2026-8841',
    sceneGradient: 'from-slate-900 via-red-950/60 to-slate-950',
    timelineMarkers: [
      {
        id: 'MRK-101-CLIP',
        alertId: 'ALT-2026-8841',
        offsetSec: 15,
        durationSec: 30,
        occurredAt: '08:07:00',
        eventType: 'Perimeter Intrusion Detected',
        aiModel: 'Veyviz-PerimNet v4.2',
        confidence: 96.4,
        severity: 'CRITICAL',
        status: 'NEW',
        ptsOffsetMs: 15000,
        bbox: { x: 24, y: 36, w: 18, h: 38, label: 'Person [96%]' },
        description: 'Extracted 60s incident clip: Unauthorized individual climbed North Gate fence line.'
      }
    ]
  },
  {
    id: 'REC-2026-901C',
    title: 'AI Clip · Tailgating at Barrier (20:42)',
    siteId: 'SITE-KOCHI-01',
    siteName: 'Kochi Logistics Hub',
    floorId: 'FL-G0',
    floorName: 'Floor 0 · Ground Yard & Perimeter',
    zoneId: 'ZN-NORTH-GATE',
    zoneName: 'Zone A1 · North Perimeter Fence',
    cameraId: 'CAM-NORTH-01',
    cameraName: 'North Gate Perimeter PTZ',
    recordingDate: '2026-11-06',
    timeSlotLabel: '20:41:30 – 20:43:00',
    recordingType: 'AI_EVENT_CLIP',
    startTime: '2026-11-06T20:41:30Z',
    endTime: '2026-11-06T20:43:00Z',
    durationSec: 90,
    sizeLabel: '64 MB',
    resolution: '4K UHD · 30 FPS',
    linkedAlertId: 'ALT-2026-8860',
    sceneGradient: 'from-slate-900 via-orange-950/60 to-slate-950',
    timelineMarkers: [
      {
        id: 'MRK-104-CLIP',
        alertId: 'ALT-2026-8860',
        offsetSec: 20,
        durationSec: 45,
        occurredAt: '20:42:00',
        eventType: 'Tailgating at Security Barrier',
        aiModel: 'Veyviz-AccessAI v3.1',
        confidence: 94.1,
        severity: 'CRITICAL',
        status: 'ESCALATED',
        ptsOffsetMs: 20000,
        bbox: { x: 60, y: 32, w: 22, h: 40, label: 'Tailgate Event [94%]' },
        description: 'Extracted 90s incident clip: Two vehicles passed boom barrier on a single RFID badge.'
      }
    ]
  },
  {
    id: 'REC-2026-901D',
    title: 'Yesterday Continuous Archive (Nov 5)',
    siteId: 'SITE-KOCHI-01',
    siteName: 'Kochi Logistics Hub',
    floorId: 'FL-G0',
    floorName: 'Floor 0 · Ground Yard & Perimeter',
    zoneId: 'ZN-NORTH-GATE',
    zoneName: 'Zone A1 · North Perimeter Fence',
    cameraId: 'CAM-NORTH-01',
    cameraName: 'North Gate Perimeter PTZ',
    recordingDate: '2026-11-05',
    timeSlotLabel: '00:00:00 – 24:00:00',
    recordingType: 'CONTINUOUS',
    startTime: '2026-11-05T00:00:00Z',
    endTime: '2026-11-05T23:59:59Z',
    durationSec: 86400,
    sizeLabel: '27.9 GB',
    resolution: '4K UHD · 30 FPS',
    linkedAlertId: null,
    sceneGradient: 'from-slate-900 via-blue-950 to-slate-950',
    timelineMarkers: [
      {
        id: 'MRK-109',
        alertId: 'ALT-2026-8511',
        offsetSec: 41200, // 11:26:40
        durationSec: 500,
        occurredAt: '11:26:40',
        eventType: 'Unescorted Visitor in Apron Zone',
        aiModel: 'Veyviz-PerimNet v4.2',
        confidence: 92.0,
        severity: 'HIGH',
        status: 'RESOLVED',
        ptsOffsetMs: 41200000,
        bbox: { x: 35, y: 40, w: 15, h: 35, label: 'Visitor [92%]' },
        description: 'Visitor wandered outside painted walkway near North Gate.'
      }
    ]
  },

  // === CAMERA 2: CAM-GATE-ANPR (2 Recordings: 1 Continuous + 1 AI Clip) ===
  {
    id: 'REC-2026-904',
    title: 'Morning Shift Continuous Stream',
    siteId: 'SITE-KOCHI-01',
    siteName: 'Kochi Logistics Hub',
    floorId: 'FL-G0',
    floorName: 'Floor 0 · Ground Yard & Perimeter',
    zoneId: 'ZN-NORTH-GATE',
    zoneName: 'Zone A1 · North Perimeter Fence',
    cameraId: 'CAM-GATE-ANPR',
    cameraName: 'South Exit Weighbridge ANPR',
    recordingDate: '2026-11-06',
    timeSlotLabel: '06:00:00 – 14:00:00',
    recordingType: 'CONTINUOUS',
    startTime: '2026-11-06T06:00:00Z',
    endTime: '2026-11-06T14:00:00Z',
    durationSec: 28800, // 8 hours
    sizeLabel: '9.6 GB',
    resolution: '2K QHD · 25 FPS',
    linkedAlertId: null,
    sceneGradient: 'from-slate-900 via-emerald-950/70 to-slate-950',
    timelineMarkers: [
      {
        id: 'MRK-401',
        alertId: 'ALT-2026-8791',
        offsetSec: 680,
        durationSec: 180,
        occurredAt: '06:11:20',
        eventType: 'Blacklisted License Plate Match',
        aiModel: 'Veyviz-ANPR v3.8',
        confidence: 98.2,
        severity: 'CRITICAL',
        status: 'ESCALATED',
        ptsOffsetMs: 680200,
        plateNumber: 'TN-38-CQ-9012',
        bbox: { x: 36, y: 46, w: 26, h: 24, label: 'ANPR: TN-38-CQ-9012 [98%]' },
        description: 'Flagged container truck matched watchlist entry #WL-209 at outbound weighbridge.'
      },
      {
        id: 'MRK-402',
        alertId: 'ALT-2026-8799',
        offsetSec: 12400,
        durationSec: 240,
        occurredAt: '09:26:40',
        eventType: 'Driver Tampering with Weighbridge Sensor',
        aiModel: 'Veyviz-BehaviorNet v2.4',
        confidence: 86.5,
        severity: 'MEDIUM',
        status: 'RESOLVED',
        ptsOffsetMs: 12400000,
        bbox: { x: 22, y: 54, w: 15, h: 32, label: 'Person Near Axle Pad [87%]' },
        description: 'Driver exited cab while axle weight calibration was in progress.'
      }
    ]
  },
  {
    id: 'REC-2026-904B',
    title: 'AI Clip · Blacklisted Plate TN-38-CQ-9012',
    siteId: 'SITE-KOCHI-01',
    siteName: 'Kochi Logistics Hub',
    floorId: 'FL-G0',
    floorName: 'Floor 0 · Ground Yard & Perimeter',
    zoneId: 'ZN-NORTH-GATE',
    zoneName: 'Zone A1 · North Perimeter Fence',
    cameraId: 'CAM-GATE-ANPR',
    cameraName: 'South Exit Weighbridge ANPR',
    recordingDate: '2026-11-06',
    timeSlotLabel: '06:11:00 – 06:12:00',
    recordingType: 'AI_EVENT_CLIP',
    startTime: '2026-11-06T06:11:00Z',
    endTime: '2026-11-06T06:12:00Z',
    durationSec: 60,
    sizeLabel: '38 MB',
    resolution: '2K QHD · 25 FPS',
    linkedAlertId: 'ALT-2026-8791',
    sceneGradient: 'from-slate-900 via-emerald-950 to-slate-950',
    timelineMarkers: [
      {
        id: 'MRK-401-CLIP',
        alertId: 'ALT-2026-8791',
        offsetSec: 20,
        durationSec: 25,
        occurredAt: '06:11:20',
        eventType: 'Blacklisted License Plate Match',
        aiModel: 'Veyviz-ANPR v3.8',
        confidence: 98.2,
        severity: 'CRITICAL',
        status: 'ESCALATED',
        ptsOffsetMs: 20000,
        plateNumber: 'TN-38-CQ-9012',
        bbox: { x: 36, y: 46, w: 26, h: 24, label: 'ANPR: TN-38-CQ-9012 [98%]' },
        description: 'Flagged container truck matched watchlist entry #WL-209.'
      }
    ]
  },

  // === CAMERA 3: CAM-DOCK-04 (AI Clip + Continuous) ===
  {
    id: 'REC-2026-902',
    title: 'AI Clip · Forklift Near-Miss Collision',
    siteId: 'SITE-KOCHI-01',
    siteName: 'Kochi Logistics Hub',
    floorId: 'FL-G0',
    floorName: 'Floor 0 · Ground Yard & Perimeter',
    zoneId: 'ZN-BAY-04',
    zoneName: 'Zone B2 · High-Value Freight Bay',
    cameraId: 'CAM-DOCK-04',
    cameraName: 'Loading Bay 04 Overhead',
    recordingDate: '2026-11-06',
    timeSlotLabel: '09:14:10 – 09:15:10',
    recordingType: 'AI_EVENT_CLIP',
    startTime: '2026-11-06T09:14:10Z',
    endTime: '2026-11-06T09:15:10Z',
    durationSec: 60,
    sizeLabel: '42 MB',
    resolution: '2K QHD · 25 FPS',
    linkedAlertId: 'ALT-2026-8890',
    sceneGradient: 'from-slate-900 via-sky-950 to-slate-950',
    timelineMarkers: [
      {
        id: 'MRK-201',
        alertId: 'ALT-2026-8890',
        offsetSec: 12,
        durationSec: 28,
        occurredAt: '09:14:22',
        eventType: 'Forklift Near-Miss Collision',
        aiModel: 'Veyviz-WarehouseSafety v4.0',
        confidence: 97.8,
        severity: 'CRITICAL',
        status: 'NEW',
        ptsOffsetMs: 12300,
        bbox: { x: 30, y: 35, w: 32, h: 36, label: 'Forklift Proximity < 0.8m [98%]' },
        description: 'Forklift #FL-09 breached 1.0m pedestrian safety halo in Bay 04 aisle.'
      }
    ]
  },

  // === CAMERA 4: CAM-VAULT-02 ===
  {
    id: 'REC-2026-903',
    title: 'AI Clip · Forced Airlock Door Open > 30s',
    siteId: 'SITE-MUM-DC',
    siteName: 'Mumbai FinTech Data Center',
    floorId: 'FL-B2',
    floorName: 'Basement L2 · Server Vaults',
    zoneId: 'ZN-CAGE-04',
    zoneName: 'Zone C4 · Biometric Airlock',
    cameraId: 'CAM-VAULT-02',
    cameraName: 'Server Vault Corridor B',
    recordingDate: '2026-11-06',
    timeSlotLabel: '10:02:00 – 10:03:30',
    recordingType: 'AI_EVENT_CLIP',
    startTime: '2026-11-06T10:02:00Z',
    endTime: '2026-11-06T10:03:30Z',
    durationSec: 90,
    sizeLabel: '68 MB',
    resolution: '4K UHD · 30 FPS',
    linkedAlertId: 'ALT-2026-8904',
    sceneGradient: 'from-slate-900 via-amber-950/70 to-slate-950',
    timelineMarkers: [
      {
        id: 'MRK-301',
        alertId: 'ALT-2026-8904',
        offsetSec: 18,
        durationSec: 40,
        occurredAt: '10:02:18',
        eventType: 'Forced Door Held Open > 30s',
        aiModel: 'Veyviz-AccessAI v3.1',
        confidence: 99.1,
        severity: 'HIGH',
        status: 'ACKNOWLEDGED',
        ptsOffsetMs: 18450,
        bbox: { x: 42, y: 22, w: 20, h: 52, label: 'Airlock Door #2 [99%]' },
        description: 'Biometric airlock door propped open during maintenance contractor escort.'
      }
    ]
  }
];

function formatDuration(sec) {
  const s = Math.max(0, Math.floor(sec));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  if (hrs > 0) {
    return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export default function VeyvizRecordingsWorkspace() {
  // --- PRIMARY UX STAGE: 'BROWSER' (Stage 1: Discover/Filter Recordings) vs 'PLAYER' (Stage 2: Inspect Selected Recording) ---
  const [workspaceStage, setWorkspaceStage] = useState('BROWSER');
  const [browserLayout, setBrowserLayout] = useState('CAMERA_GROUPED'); // 'CAMERA_GROUPED' | 'FLAT_GRID'

  const [recordings, setRecordings] = useState(INITIAL_RECORDINGS);
  const [selectedRecId, setSelectedRecId] = useState(INITIAL_RECORDINGS[0].id);

  // Spatial Hierarchy Filters (Site -> Floor -> Zone -> Camera)
  const [selectedSiteId, setSelectedSiteId] = useState('ALL');
  const [selectedFloorId, setSelectedFloorId] = useState('ALL');
  const [selectedZoneId, setSelectedZoneId] = useState('ALL');
  const [selectedCameraId, setSelectedCameraId] = useState('ALL');

  const [hierarchySearch, setHierarchySearch] = useState('');
  const [isCommandPaletteOpen, setIsCommandPaletteOpen] = useState(false);

  // Custom Date & Time Window Filter State
  const [datePreset, setDatePreset] = useState('ALL'); // 'ALL' | 'TODAY' | 'YESTERDAY' | 'CUSTOM'
  const [customStartDate, setCustomStartDate] = useState('2026-11-05');
  const [customStartTime, setCustomStartTime] = useState('00:00');
  const [customEndDate, setCustomEndDate] = useState('2026-11-06');
  const [customEndTime, setCustomEndTime] = useState('23:59');
  const [isCustomDateOpen, setIsCustomDateOpen] = useState(false);

  // Recording Mode & Search Filters (No technical storage clutter!)
  const [streamModeFilter, setStreamModeFilter] = useState('ALL'); // 'ALL' | 'CONTINUOUS' | 'AI_EVENT_CLIP'
  const [severityFilter, setSeverityFilter] = useState('ALL');
  const [searchQuery, setSearchQuery] = useState('');

  // Playback & Timeline state
  const [isPlaying, setIsPlaying] = useState(true);
  const [currentTimeSec, setCurrentTimeSec] = useState(29220);
  const [playbackSpeed, setPlaybackSpeed] = useState(1);
  const [showAiBboxOverlay, setShowAiBboxOverlay] = useState(true);
  const [timelineZoom, setTimelineZoom] = useState(1);
  const [selectedMarker, setSelectedMarker] = useState(INITIAL_RECORDINGS[0].timelineMarkers[1]);
  const [isPlayerFullscreen, setIsPlayerFullscreen] = useState(false);

  // Alert Detail Drawer & AI Contract Modal
  const [activeAlertDrawer, setActiveAlertDrawer] = useState(null);
  const [showAiContractModal, setShowAiContractModal] = useState(false);

  // FLOATING & DRAGGABLE LIVE STREAM POPUP STATE
  const [isLivePopupOpen, setIsLivePopupOpen] = useState(false);
  const [livePopupMinimized, setLivePopupMinimized] = useState(false);
  const [liveStreamQuality, setLiveStreamQuality] = useState('HD');
  const [popupCoords, setPopupCoords] = useState({ x: 520, y: 120 });
  const [isDraggingPopup, setIsDraggingPopup] = useState(false);
  const dragOffsetRef = useRef({ dx: 0, dy: 0 });

  // Delete confirmation modal
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [toastMessage, setToastMessage] = useState(null);

  const timelineTrackRef = useRef(null);
  const timelineViewportRef = useRef(null);
  const playerContainerRef = useRef(null);
  const [isScrubbing, setIsScrubbing] = useState(false);

  const handleToggleFullscreen = () => {
    setIsPlayerFullscreen((prev) => !prev);
  };

  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.key === 'Escape' && isPlayerFullscreen) {
        setIsPlayerFullscreen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isPlayerFullscreen]);

  // Derived active recording
  const activeRecording = useMemo(() => {
    return recordings.find((r) => r.id === selectedRecId) || recordings[0];
  }, [recordings, selectedRecId]);

  const scrollToTimeSec = (targetSec, customZoom = timelineZoom) => {
    if (!timelineViewportRef.current || !activeRecording) return;
    const viewport = timelineViewportRef.current;
    const totalTrackWidth = viewport.clientWidth * customZoom;
    const targetX = (targetSec / activeRecording.durationSec) * totalTrackWidth;
    viewport.scrollTo({
      left: Math.max(0, targetX - viewport.clientWidth / 2),
      behavior: 'smooth'
    });
  };

  const handleSetTimelineZoom = (nextZoom) => {
    const clamped = Math.max(1, Math.min(48, nextZoom));
    setTimelineZoom(clamped);
    setTimeout(() => scrollToTimeSec(currentTimeSec, clamped), 20);
  };

  useEffect(() => {
    if (typeof window !== 'undefined') {
      setPopupCoords({
        x: Math.max(20, window.innerWidth - 440),
        y: Math.max(70, window.innerHeight - 330)
      });
    }
  }, []);

  const handleStartDragPopup = (clientX, clientY) => {
    setIsDraggingPopup(true);
    dragOffsetRef.current = {
      dx: clientX - popupCoords.x,
      dy: clientY - popupCoords.y
    };
  };

  useEffect(() => {
    if (!isDraggingPopup) return;
    const handleMove = (e) => {
      const clientX = e.touches ? e.touches[0].clientX : e.clientX;
      const clientY = e.touches ? e.touches[0].clientY : e.clientY;
      const maxX = Math.max(40, window.innerWidth - 260);
      const maxY = Math.max(40, window.innerHeight - 80);
      setPopupCoords({
        x: Math.max(12, Math.min(maxX, clientX - dragOffsetRef.current.dx)),
        y: Math.max(12, Math.min(maxY, clientY - dragOffsetRef.current.dy))
      });
    };
    const handleUp = () => setIsDraggingPopup(false);
    window.addEventListener('mousemove', handleMove);
    window.addEventListener('mouseup', handleUp);
    window.addEventListener('touchmove', handleMove);
    window.addEventListener('touchend', handleUp);
    return () => {
      window.removeEventListener('mousemove', handleMove);
      window.removeEventListener('mouseup', handleUp);
      window.removeEventListener('touchmove', handleMove);
      window.removeEventListener('touchend', handleUp);
    };
  }, [isDraggingPopup]);

  // Flatten all cameras with their Site/Floor/Zone lineage
  const flatCameraDirectory = useMemo(() => {
    const list = [];
    SPATIAL_HIERARCHY.forEach((site) => {
      site.floors.forEach((floor) => {
        floor.zones.forEach((zone) => {
          zone.cameras.forEach((cam) => {
            const camRecs = recordings.filter((r) => r.cameraId === cam.cameraId);
            const alertCount = camRecs.reduce((acc, r) => acc + r.timelineMarkers.length, 0);
            list.push({
              siteId: site.siteId,
              siteName: site.siteName,
              floorId: floor.floorId,
              floorName: floor.floorName,
              zoneId: zone.zoneId,
              zoneName: zone.zoneName,
              cameraId: cam.cameraId,
              cameraName: cam.cameraName,
              recCount: camRecs.length,
              alertCount
            });
          });
        });
      });
    });
    return list;
  }, [recordings]);

  const availableFloors = useMemo(() => {
    const floors = [];
    SPATIAL_HIERARCHY.forEach((site) => {
      if (selectedSiteId === 'ALL' || site.siteId === selectedSiteId) {
        site.floors.forEach((f) => floors.push({ ...f, siteId: site.siteId, siteName: site.siteName }));
      }
    });
    return floors;
  }, [selectedSiteId]);

  const availableZones = useMemo(() => {
    const zones = [];
    availableFloors.forEach((floor) => {
      if (selectedFloorId === 'ALL' || floor.floorId === selectedFloorId) {
        floor.zones.forEach((z) =>
          zones.push({ ...z, floorId: floor.floorId, floorName: floor.floorName, siteId: floor.siteId })
        );
      }
    });
    return zones;
  }, [availableFloors, selectedFloorId]);

  const availableCameras = useMemo(() => {
    return flatCameraDirectory.filter((c) => {
      if (selectedSiteId !== 'ALL' && c.siteId !== selectedSiteId) return false;
      if (selectedFloorId !== 'ALL' && c.floorId !== selectedFloorId) return false;
      if (selectedZoneId !== 'ALL' && c.zoneId !== selectedZoneId) return false;
      if (hierarchySearch.trim() !== '') {
        const q = hierarchySearch.toLowerCase();
        const match =
          c.cameraName.toLowerCase().includes(q) ||
          c.cameraId.toLowerCase().includes(q) ||
          c.zoneName.toLowerCase().includes(q) ||
          c.floorName.toLowerCase().includes(q) ||
          c.siteName.toLowerCase().includes(q);
        if (!match) return false;
      }
      return true;
    });
  }, [flatCameraDirectory, selectedSiteId, selectedFloorId, selectedZoneId, hierarchySearch]);

  // Filtered recordings list
  const filteredRecordings = useMemo(() => {
    return recordings.filter((rec) => {
      if (selectedSiteId !== 'ALL' && rec.siteId !== selectedSiteId) return false;
      if (selectedFloorId !== 'ALL' && rec.floorId !== selectedFloorId) return false;
      if (selectedZoneId !== 'ALL' && rec.zoneId !== selectedZoneId) return false;
      if (selectedCameraId !== 'ALL' && rec.cameraId !== selectedCameraId) return false;

      if (datePreset === 'TODAY' && rec.recordingDate !== '2026-11-06') return false;
      if (datePreset === 'YESTERDAY' && rec.recordingDate !== '2026-11-05') return false;
      if (datePreset === 'CUSTOM') {
        const recStartMs = new Date(rec.startTime).getTime();
        const recEndMs = new Date(rec.endTime).getTime();
        const filterStartMs = new Date(`${customStartDate}T${customStartTime || '00:00'}:00Z`).getTime();
        const filterEndMs = new Date(`${customEndDate}T${customEndTime || '23:59'}:59Z`).getTime();
        if (!Number.isNaN(filterStartMs) && !Number.isNaN(filterEndMs)) {
          if (recEndMs < filterStartMs || recStartMs > filterEndMs) return false;
        }
      }

      if (streamModeFilter !== 'ALL' && rec.recordingType !== streamModeFilter) return false;
      if (severityFilter !== 'ALL') {
        const hasSeverity = rec.timelineMarkers.some((m) => m.severity === severityFilter);
        if (!hasSeverity) return false;
      }
      if (searchQuery.trim() !== '') {
        const q = searchQuery.toLowerCase();
        const matchCam =
          rec.title.toLowerCase().includes(q) ||
          rec.cameraName.toLowerCase().includes(q) ||
          rec.cameraId.toLowerCase().includes(q) ||
          rec.floorName.toLowerCase().includes(q) ||
          rec.zoneName.toLowerCase().includes(q);
        const matchSite = rec.siteName.toLowerCase().includes(q);
        const matchAlert = rec.timelineMarkers.some(
          (m) =>
            m.alertId.toLowerCase().includes(q) ||
            m.eventType.toLowerCase().includes(q) ||
            (m.plateNumber && m.plateNumber.toLowerCase().includes(q))
        );
        if (!matchCam && !matchSite && !matchAlert) return false;
      }
      return true;
    });
  }, [
    recordings,
    selectedSiteId,
    selectedFloorId,
    selectedZoneId,
    selectedCameraId,
    datePreset,
    customStartDate,
    customStartTime,
    customEndDate,
    customEndTime,
    streamModeFilter,
    severityFilter,
    searchQuery
  ]);

  // Group filtered recordings by Camera so operators can clearly see when a single camera has multiple Continuous Streams & AI Clips
  const recordingsGroupedByCamera = useMemo(() => {
    const map = new Map();
    filteredRecordings.forEach((rec) => {
      if (!map.has(rec.cameraId)) {
        map.set(rec.cameraId, {
          cameraId: rec.cameraId,
          cameraName: rec.cameraName,
          siteName: rec.siteName,
          floorName: rec.floorName,
          zoneName: rec.zoneName,
          continuousList: [],
          clipList: [],
          allItems: []
        });
      }
      const group = map.get(rec.cameraId);
      group.allItems.push(rec);
      if (rec.recordingType === 'CONTINUOUS') {
        group.continuousList.push(rec);
      } else {
        group.clipList.push(rec);
      }
    });
    return Array.from(map.values());
  }, [filteredRecordings]);

  // Sibling recordings for the currently active camera (shown in Stage 2 Player switcher bar)
  const siblingRecordingsForActiveCam = useMemo(() => {
    if (!activeRecording) return [];
    return recordings.filter((r) => r.cameraId === activeRecording.cameraId);
  }, [recordings, activeRecording]);

  // Find active marker at current playhead
  const activePlayheadMarker = useMemo(() => {
    if (!activeRecording) return null;
    return (
      activeRecording.timelineMarkers.find(
        (m) => currentTimeSec >= m.offsetSec && currentTimeSec <= m.offsetSec + m.durationSec
      ) || null
    );
  }, [activeRecording, currentTimeSec]);

  const showToast = (msg) => {
    setToastMessage(msg);
    setTimeout(() => {
      setToastMessage((prev) => (prev === msg ? null : prev));
    }, 3200);
  };

  useEffect(() => {
    if (workspaceStage !== 'PLAYER' || !isPlaying || isScrubbing || !activeRecording) return;
    const interval = setInterval(() => {
      setCurrentTimeSec((prev) => {
        const next = prev + playbackSpeed;
        if (next >= activeRecording.durationSec) {
          return 0;
        }
        return next;
      });
    }, 1000);
    return () => clearInterval(interval);
  }, [workspaceStage, isPlaying, isScrubbing, playbackSpeed, activeRecording]);

  // Open a recording in the dedicated Player & Timeline Studio
  const handleOpenRecordingInPlayer = (rec, jumpToMarker = null) => {
    setSelectedRecId(rec.id);
    const targetMarker = jumpToMarker || rec.timelineMarkers[0] || null;
    setSelectedMarker(targetMarker);
    const startSec = targetMarker ? targetMarker.offsetSec : 0;
    setCurrentTimeSec(startSec);
    setTimelineZoom(1);
    setWorkspaceStage('PLAYER');
    setTimeout(() => scrollToTimeSec(startSec, 1), 40);
  };

  const handleSelectHierarchyScope = ({ siteId = 'ALL', floorId = 'ALL', zoneId = 'ALL', cameraId = 'ALL' }) => {
    setSelectedSiteId(siteId);
    setSelectedFloorId(floorId);
    setSelectedZoneId(zoneId);
    setSelectedCameraId(cameraId);
  };

  const seekFromClientX = (clientX) => {
    if (!timelineTrackRef.current || !activeRecording) return;
    const rect = timelineTrackRef.current.getBoundingClientRect();
    const clampedX = Math.max(0, Math.min(clientX - rect.left, rect.width));
    const nextSec = Math.round((clampedX / rect.width) * activeRecording.durationSec);
    setCurrentTimeSec(nextSec);
  };

  useEffect(() => {
    if (!isScrubbing) return;
    const onMove = (e) => seekFromClientX(e.clientX);
    const onUp = () => setIsScrubbing(false);
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, [isScrubbing, activeRecording]);

  const jumpToAdjacentMarker = (direction) => {
    if (!activeRecording || activeRecording.timelineMarkers.length === 0) return;
    const sorted = [...activeRecording.timelineMarkers].sort((a, b) => a.offsetSec - b.offsetSec);
    if (direction === 'NEXT') {
      const next = sorted.find((m) => m.offsetSec > currentTimeSec + 2) || sorted[0];
      setCurrentTimeSec(next.offsetSec);
      setSelectedMarker(next);
      scrollToTimeSec(next.offsetSec);
    } else {
      const prev = [...sorted].reverse().find((m) => m.offsetSec < currentTimeSec - 2) || sorted[sorted.length - 1];
      setCurrentTimeSec(prev.offsetSec);
      setSelectedMarker(prev);
      scrollToTimeSec(prev.offsetSec);
    }
  };

  const timelineTicks = useMemo(() => {
    if (!activeRecording) return [];
    const baseTickCount = Math.min(48, Math.max(6, Math.round(6 * timelineZoom)));
    const ticks = [];
    for (let i = 0; i <= baseTickCount; i++) {
      const ratio = i / baseTickCount;
      const sec = Math.round(ratio * activeRecording.durationSec);
      ticks.push({
        ratioPct: ratio * 100,
        label: formatDuration(sec)
      });
    }
    return ticks;
  }, [activeRecording, timelineZoom]);

  const handleUpdateAlertStatus = (alertId, newStatus) => {
    setRecordings((prev) =>
      prev.map((rec) => ({
        ...rec,
        timelineMarkers: rec.timelineMarkers.map((m) =>
          m.alertId === alertId ? { ...m, status: newStatus } : m
        )
      }))
    );
    if (selectedMarker?.alertId === alertId) {
      setSelectedMarker((prev) => (prev ? { ...prev, status: newStatus } : null));
    }
    if (activeAlertDrawer?.alertId === alertId) {
      setActiveAlertDrawer((prev) => (prev ? { ...prev, status: newStatus } : null));
    }
    showToast(`Alert ${alertId} marked as ${newStatus}`);
  };

  const handleConfirmDelete = () => {
    if (!deleteTarget) return;
    const remaining = recordings.filter((r) => r.id !== deleteTarget.id);
    setRecordings(remaining);
    if (selectedRecId === deleteTarget.id && remaining.length > 0) {
      setSelectedRecId(remaining[0].id);
    }
    showToast(`Recording ${deleteTarget.id} removed`);
    setDeleteTarget(null);
  };

  const displayedMarker = activePlayheadMarker || selectedMarker || activeRecording?.timelineMarkers[0];

  return (
    <div className="min-h-screen bg-[#0B1220] text-slate-100 flex flex-col font-sans selection:bg-blue-600 selection:text-white">
      {/* TOP GLOBAL HEADER BAR */}
      <header className="h-14 border-b border-slate-800/90 bg-[#0F172A]/95 backdrop-blur px-5 flex items-center justify-between sticky top-0 z-30">
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 rounded-lg bg-blue-600 flex items-center justify-center shadow-lg shadow-blue-600/30">
            <Video className="w-4 h-4 text-white" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <span className="font-bold tracking-tight text-white text-sm">VEYVIZ RECORDINGS</span>
              <div className="inline-flex rounded-lg bg-slate-900 p-0.5 border border-slate-800 ml-2">
                <button
                  type="button"
                  onClick={() => setWorkspaceStage('BROWSER')}
                  className={`px-2.5 py-1 rounded-md text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-all ${
                    workspaceStage === 'BROWSER'
                      ? 'bg-blue-600 text-white shadow'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <LayoutGrid className="w-3.5 h-3.5" />
                  <span>1. Browse & Filter Recordings ({filteredRecordings.length})</span>
                </button>
                <button
                  type="button"
                  onClick={() => setWorkspaceStage('PLAYER')}
                  className={`px-2.5 py-1 rounded-md text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-all ${
                    workspaceStage === 'PLAYER'
                      ? 'bg-blue-600 text-white shadow'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <Play className="w-3.5 h-3.5" />
                  <span>2. Playback & Timeline Studio ({activeRecording?.cameraName})</span>
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* Right Actions: Quick Camera Jump (⌘K) + Floating Live Stream */}
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => setIsCommandPaletteOpen(true)}
            className="px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-900 hover:bg-slate-800 text-slate-200 border border-slate-700 flex items-center gap-2 cursor-pointer"
          >
            <Search className="w-3.5 h-3.5 text-blue-400" />
            <span>Quick Find Camera...</span>
            <kbd className="px-1.5 py-0.5 text-[10px] font-mono bg-slate-800 text-slate-400 rounded border border-slate-700">
              ⌘K
            </kbd>
          </button>

          <button
            type="button"
            onClick={() => setShowAiContractModal(true)}
            className="px-3 py-1.5 rounded-lg text-xs font-medium bg-indigo-500/15 hover:bg-indigo-500/25 text-indigo-300 border border-indigo-500/30 flex items-center gap-1.5 cursor-pointer"
          >
            <Cpu className="w-3.5 h-3.5 text-indigo-400" />
            <span>Arch & Storage Spec</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setIsLivePopupOpen(true);
              setLivePopupMinimized(false);
            }}
            className="flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-red-600/20 hover:bg-red-600/30 text-red-300 border border-red-500/40 transition-all shadow-sm cursor-pointer"
          >
            <span className="w-2 h-2 rounded-full bg-red-500 animate-ping" />
            <Radio className="w-3.5 h-3.5 text-red-400" />
            <span>Live Stream ({activeRecording?.cameraId})</span>
          </button>
        </div>
      </header>

      {/* UNIFIED CASCADING FILTER BAR (CLEAN: SITE > FLOOR > ZONE > CAMERA + DATE/TIME + STREAM TYPE) */}
      <section className="border-b border-slate-800/80 bg-[#0F172A]/85 px-5 py-3 flex flex-col gap-2.5 relative z-20">
        {/* ROW 1: CASCADING HIERARCHY SCOPE + DATE RANGE */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1 mr-1">
              <Layers className="w-3.5 h-3.5 text-blue-400" />
              Location:
            </span>

            {/* 1. Site Dropdown */}
            <div className="flex items-center bg-slate-900 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs">
              <Building2 className="w-3.5 h-3.5 text-indigo-400 mr-1.5 shrink-0" />
              <select
                value={selectedSiteId}
                onChange={(e) =>
                  handleSelectHierarchyScope({
                    siteId: e.target.value,
                    floorId: 'ALL',
                    zoneId: 'ALL',
                    cameraId: 'ALL'
                  })
                }
                className="bg-transparent text-slate-100 text-xs outline-none cursor-pointer"
              >
                <option value="ALL" className="bg-slate-900">
                  All Sites ({SPATIAL_HIERARCHY.length})
                </option>
                {SPATIAL_HIERARCHY.map((s) => (
                  <option key={s.siteId} value={s.siteId} className="bg-slate-900">
                    {s.siteName}
                  </option>
                ))}
              </select>
            </div>

            <ChevronRight className="w-3.5 h-3.5 text-slate-600" />

            {/* 2. Floor Dropdown */}
            <div className="flex items-center bg-slate-900 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs">
              <Layers className="w-3.5 h-3.5 text-emerald-400 mr-1.5 shrink-0" />
              <select
                value={selectedFloorId}
                onChange={(e) =>
                  handleSelectHierarchyScope({
                    siteId: selectedSiteId,
                    floorId: e.target.value,
                    zoneId: 'ALL',
                    cameraId: 'ALL'
                  })
                }
                className="bg-transparent text-slate-100 text-xs outline-none cursor-pointer"
              >
                <option value="ALL" className="bg-slate-900">
                  All Floors ({availableFloors.length})
                </option>
                {availableFloors.map((f) => (
                  <option key={f.floorId} value={f.floorId} className="bg-slate-900">
                    {f.floorName}
                  </option>
                ))}
              </select>
            </div>

            <ChevronRight className="w-3.5 h-3.5 text-slate-600" />

            {/* 3. Zone Dropdown */}
            <div className="flex items-center bg-slate-900 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs">
              <MapPin className="w-3.5 h-3.5 text-amber-400 mr-1.5 shrink-0" />
              <select
                value={selectedZoneId}
                onChange={(e) =>
                  handleSelectHierarchyScope({
                    siteId: selectedSiteId,
                    floorId: selectedFloorId,
                    zoneId: e.target.value,
                    cameraId: 'ALL'
                  })
                }
                className="bg-transparent text-slate-100 text-xs outline-none cursor-pointer"
              >
                <option value="ALL" className="bg-slate-900">
                  All Zones ({availableZones.length})
                </option>
                {availableZones.map((z) => (
                  <option key={z.zoneId} value={z.zoneId} className="bg-slate-900">
                    {z.zoneName}
                  </option>
                ))}
              </select>
            </div>

            <ChevronRight className="w-3.5 h-3.5 text-slate-600" />

            {/* 4. Camera Dropdown */}
            <div className="flex items-center bg-slate-900 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs">
              <Camera className="w-3.5 h-3.5 text-blue-400 mr-1.5 shrink-0" />
              <select
                value={selectedCameraId}
                onChange={(e) =>
                  handleSelectHierarchyScope({
                    siteId: selectedSiteId,
                    floorId: selectedFloorId,
                    zoneId: selectedZoneId,
                    cameraId: e.target.value
                  })
                }
                className="bg-transparent text-slate-100 text-xs outline-none cursor-pointer"
              >
                <option value="ALL" className="bg-slate-900">
                  All Cameras ({availableCameras.length})
                </option>
                {availableCameras.map((c) => (
                  <option key={c.cameraId} value={c.cameraId} className="bg-slate-900">
                    {c.cameraName} ({c.recCount} recordings)
                  </option>
                ))}
              </select>
            </div>

            {(selectedSiteId !== 'ALL' ||
              selectedFloorId !== 'ALL' ||
              selectedZoneId !== 'ALL' ||
              selectedCameraId !== 'ALL') && (
              <button
                type="button"
                onClick={() => handleSelectHierarchyScope({})}
                className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-blue-300 border border-slate-700 cursor-pointer"
              >
                Reset Location
              </button>
            )}
          </div>

          {/* Right: Date & Custom Time Window Picker */}
          <div className="flex items-center gap-2 relative">
            <div className="inline-flex rounded-lg bg-slate-900 p-0.5 border border-slate-800">
              {[
                { id: 'ALL', label: 'All Dates' },
                { id: 'TODAY', label: 'Today (Nov 6)' },
                { id: 'YESTERDAY', label: 'Yesterday (Nov 5)' },
                { id: 'CUSTOM', label: 'Custom Date & Time' }
              ].map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => {
                    setDatePreset(preset.id);
                    if (preset.id === 'CUSTOM') {
                      setIsCustomDateOpen(true);
                    } else {
                      setIsCustomDateOpen(false);
                    }
                  }}
                  className={`px-2.5 py-1 rounded-md text-xs font-medium transition-all cursor-pointer flex items-center gap-1 ${
                    datePreset === preset.id
                      ? 'bg-blue-600 text-white shadow-sm'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {preset.id === 'CUSTOM' && <Calendar className="w-3 h-3" />}
                  <span>{preset.label}</span>
                </button>
              ))}
            </div>

            {datePreset === 'CUSTOM' && (
              <button
                type="button"
                onClick={() => setIsCustomDateOpen((o) => !o)}
                className="px-2.5 py-1 rounded-lg bg-blue-500/15 border border-blue-500/40 text-blue-300 font-mono text-[11px] flex items-center gap-1.5 cursor-pointer"
              >
                <Clock className="w-3 h-3" />
                <span>
                  {customStartDate} {customStartTime} → {customEndDate} {customEndTime}
                </span>
              </button>
            )}

            {isCustomDateOpen && (
              <div className="absolute right-0 top-10 z-50 w-96 bg-slate-950 border border-slate-700 rounded-xl shadow-2xl p-4 space-y-3">
                <div className="flex items-center justify-between border-b border-slate-800 pb-2">
                  <span className="text-xs font-bold text-white flex items-center gap-1.5">
                    <Calendar className="w-3.5 h-3.5 text-blue-400" />
                    Custom Date & Time Window
                  </span>
                  <button
                    type="button"
                    onClick={() => setIsCustomDateOpen(false)}
                    className="text-slate-400 hover:text-white cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-2.5 text-xs">
                  <div>
                    <label className="text-[11px] text-slate-400 block mb-1">Start Date</label>
                    <input
                      type="date"
                      value={customStartDate}
                      onChange={(e) => setCustomStartDate(e.target.value)}
                      className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white font-mono outline-none focus:border-blue-500"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] text-slate-400 block mb-1">Start Time (24h)</label>
                    <input
                      type="time"
                      value={customStartTime}
                      onChange={(e) => setCustomStartTime(e.target.value)}
                      className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white font-mono outline-none focus:border-blue-500"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] text-slate-400 block mb-1">End Date</label>
                    <input
                      type="date"
                      value={customEndDate}
                      onChange={(e) => setCustomEndDate(e.target.value)}
                      className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white font-mono outline-none focus:border-blue-500"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] text-slate-400 block mb-1">End Time (24h)</label>
                    <input
                      type="time"
                      value={customEndTime}
                      onChange={(e) => setCustomEndTime(e.target.value)}
                      className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white font-mono outline-none focus:border-blue-500"
                    />
                  </div>
                </div>

                <div className="flex justify-end gap-2 pt-2 border-t border-slate-800">
                  <button
                    type="button"
                    onClick={() => {
                      setDatePreset('ALL');
                      setIsCustomDateOpen(false);
                    }}
                    className="px-3 py-1.5 rounded-lg bg-slate-800 text-slate-300 text-xs cursor-pointer"
                  >
                    Reset
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setDatePreset('CUSTOM');
                      setIsCustomDateOpen(false);
                      showToast(`Applied custom window: ${customStartDate} ${customStartTime} to ${customEndDate} ${customEndTime}`);
                    }}
                    className="px-3.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold cursor-pointer"
                  >
                    Apply Range
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* ROW 2: RECORDING TYPE (BOTH CONTINUOUS & CLIPS), SEVERITY & SEARCH */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-800/60">
          <div className="flex flex-wrap items-center gap-3">
            <div className="inline-flex rounded-lg bg-slate-900 p-0.5 border border-slate-800">
              {[
                { id: 'ALL', label: 'All Recordings (Continuous + Event Clips)' },
                { id: 'CONTINUOUS', label: '24/7 Continuous Recordings' },
                { id: 'AI_EVENT_CLIP', label: 'AI Event Clips Only' }
              ].map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setStreamModeFilter(tab.id)}
                  className={`px-3 py-1 rounded-md text-xs font-medium transition-all cursor-pointer ${
                    streamModeFilter === tab.id
                      ? 'bg-blue-600 text-white shadow-sm'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {/* Alert Severity Filter */}
            <div className="flex items-center gap-1">
              <span className="text-[11px] text-slate-400 mr-1">Alert Severity:</span>
              {['ALL', 'CRITICAL', 'HIGH', 'MEDIUM'].map((sev) => (
                <button
                  key={sev}
                  type="button"
                  onClick={() => setSeverityFilter(sev)}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-medium border cursor-pointer transition-all ${
                    severityFilter === sev
                      ? 'bg-slate-800 text-white border-blue-500'
                      : 'bg-slate-900/60 text-slate-400 border-slate-800 hover:text-slate-200'
                  }`}
                >
                  {sev === 'ALL' ? 'Any' : SEVERITY_CONFIG[sev].label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search by camera, event, Alert ID, license plate..."
                className="bg-slate-900 border border-slate-800 focus:border-blue-500 rounded-lg pl-8 pr-3 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 outline-none w-72"
              />
            </div>

            {workspaceStage === 'BROWSER' && (
              <div className="inline-flex rounded-lg bg-slate-900 p-0.5 border border-slate-800">
                <button
                  type="button"
                  onClick={() => setBrowserLayout('CAMERA_GROUPED')}
                  className={`px-2.5 py-1 rounded text-xs flex items-center gap-1 cursor-pointer ${
                    browserLayout === 'CAMERA_GROUPED' ? 'bg-slate-800 text-white font-semibold' : 'text-slate-400'
                  }`}
                  title="Group multiple Continuous & Event Clip recordings under each camera"
                >
                  <List className="w-3.5 h-3.5" />
                  <span>Grouped by Camera</span>
                </button>
                <button
                  type="button"
                  onClick={() => setBrowserLayout('FLAT_GRID')}
                  className={`px-2.5 py-1 rounded text-xs flex items-center gap-1 cursor-pointer ${
                    browserLayout === 'FLAT_GRID' ? 'bg-slate-800 text-white font-semibold' : 'text-slate-400'
                  }`}
                  title="Show all recordings in a flat card grid"
                >
                  <LayoutGrid className="w-3.5 h-3.5" />
                  <span>Card Grid</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* =====================================================================
          STAGE 1: SPACIOUS RECORDINGS BROWSER (HANDLES MULTIPLE RECORDINGS PER CAMERA CLEANLY)
          ===================================================================== */}
      {workspaceStage === 'BROWSER' && (
        <div className="flex-1 p-6 max-w-[1600px] w-full mx-auto space-y-6 overflow-y-auto">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <h1 className="text-lg font-bold text-white">
                Filtered Recordings ({filteredRecordings.length} recordings across {recordingsGroupedByCamera.length} cameras)
              </h1>
              <p className="text-xs text-slate-400 mt-0.5">
                Each camera below displays both its <strong className="text-slate-200">24/7 Continuous Streams</strong> (with embedded AI event markers) and its standalone <strong className="text-slate-200">AI Event Clips</strong>. Click any recording or event marker to open the Playback & Timeline Studio.
              </p>
            </div>
          </div>

          {browserLayout === 'CAMERA_GROUPED' ? (
            <div className="space-y-5">
              {recordingsGroupedByCamera.map((group) => (
                <div
                  key={group.cameraId}
                  className="bg-[#0F172A] border border-slate-800 rounded-2xl overflow-hidden shadow-lg"
                >
                  {/* Camera Group Header */}
                  <div className="px-5 py-3.5 bg-slate-900/90 border-b border-slate-800 flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <div className="w-9 h-9 rounded-xl bg-blue-600/20 border border-blue-500/40 flex items-center justify-center text-blue-400">
                        <Camera className="w-5 h-5" />
                      </div>
                      <div>
                        <div className="flex items-center gap-2">
                          <h2 className="text-sm font-bold text-white">{group.cameraName}</h2>
                          <span className="text-xs font-mono px-2 py-0.5 rounded bg-slate-800 text-blue-300 border border-slate-700">
                            {group.cameraId}
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5 text-xs text-slate-400 mt-0.5">
                          <span className="text-indigo-300">{group.siteName}</span>
                          <span>›</span>
                          <span className="text-emerald-300">{group.floorName}</span>
                          <span>›</span>
                          <span className="text-amber-300">{group.zoneName}</span>
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <span className="px-2.5 py-1 rounded-lg bg-blue-500/15 text-blue-300 border border-blue-500/30 text-xs font-medium">
                        {group.continuousList.length} Continuous {group.continuousList.length === 1 ? 'Stream' : 'Streams'}
                      </span>
                      <span className="px-2.5 py-1 rounded-lg bg-purple-500/15 text-purple-300 border border-purple-500/30 text-xs font-medium">
                        {group.clipList.length} AI Event {group.clipList.length === 1 ? 'Clip' : 'Clips'}
                      </span>
                    </div>
                  </div>

                  {/* All Recordings Under This Camera (Continuous + Clips Side by Side) */}
                  <div className="p-5 grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                    {group.allItems.map((rec) => {
                      const isContinuous = rec.recordingType === 'CONTINUOUS';
                      return (
                        <div
                          key={rec.id}
                          onClick={() => handleOpenRecordingInPlayer(rec)}
                          className="group rounded-xl bg-slate-900/75 hover:bg-slate-900 border border-slate-800 hover:border-blue-500/60 transition-all overflow-hidden flex flex-col justify-between cursor-pointer shadow-md"
                        >
                          <div>
                            {/* Video Preview Header */}
                            <div
                              className={`relative h-36 bg-gradient-to-br ${rec.sceneGradient} p-3 flex flex-col justify-between border-b border-slate-800`}
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span
                                  className={`px-2.5 py-0.5 rounded-md text-[11px] font-bold uppercase tracking-wide border ${
                                    isContinuous
                                      ? 'bg-blue-600/80 text-white border-blue-400'
                                      : 'bg-purple-600/80 text-white border-purple-400'
                                  }`}
                                >
                                  {isContinuous ? '24/7 Continuous' : 'AI Event Clip'}
                                </span>
                                <span className="px-2 py-0.5 rounded bg-black/70 text-slate-200 font-mono text-[11px] border border-slate-700">
                                  {formatDuration(rec.durationSec)}
                                </span>
                              </div>

                              {/* Center Play Hover Button */}
                              <div className="self-center w-11 h-11 rounded-full bg-blue-600/90 group-hover:scale-110 transition-transform flex items-center justify-center text-white shadow-lg">
                                <Play className="w-5 h-5 ml-0.5" />
                              </div>

                              <div className="flex items-center justify-between text-[11px] font-mono text-slate-200 bg-black/65 px-2.5 py-1 rounded backdrop-blur-sm">
                                <span className="flex items-center gap-1">
                                  <Calendar className="w-3 h-3 text-blue-400" />
                                  {rec.recordingDate}
                                </span>
                                <span>{rec.timeSlotLabel}</span>
                              </div>
                            </div>

                            {/* Card Body */}
                            <div className="p-3.5 space-y-2.5">
                              <div className="flex items-start justify-between gap-2">
                                <h3 className="text-sm font-bold text-white group-hover:text-blue-400 transition-colors">
                                  {rec.title}
                                </h3>
                                <span className="text-[11px] font-mono text-slate-400 shrink-0">{rec.sizeLabel}</span>
                              </div>

                              {/* Mini Visual Timeline Strip Inside Card */}
                              <div className="space-y-1">
                                <div className="flex items-center justify-between text-[11px] text-slate-400">
                                  <span>{rec.timelineMarkers.length} AI Alert Markers</span>
                                  <span className="text-blue-400 font-medium">Click to open timeline →</span>
                                </div>
                                <div className="h-2 w-full bg-slate-950 rounded-full relative overflow-hidden border border-slate-800">
                                  {rec.timelineMarkers.map((m) => {
                                    const leftPct = (m.offsetSec / rec.durationSec) * 100;
                                    const widthPct = Math.max(4, (m.durationSec / rec.durationSec) * 100);
                                    return (
                                      <span
                                        key={m.id}
                                        style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                                        className={`absolute inset-y-0 rounded-full ${SEVERITY_CONFIG[m.severity].barColor}`}
                                      />
                                    );
                                  })}
                                </div>
                              </div>

                              {/* Quick Jump Chips for Events inside this Recording */}
                              <div className="flex flex-wrap gap-1.5 pt-1">
                                {rec.timelineMarkers.slice(0, 3).map((m) => (
                                  <button
                                    key={m.id}
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      handleOpenRecordingInPlayer(rec, m);
                                    }}
                                    className={`px-2 py-0.5 rounded text-[10px] font-medium border flex items-center gap-1 cursor-pointer hover:opacity-90 ${
                                      SEVERITY_CONFIG[m.severity].badge
                                    }`}
                                  >
                                    <span className="font-mono">{m.occurredAt}</span>
                                    <span className="truncate max-w-[130px]">{m.eventType}</span>
                                  </button>
                                ))}
                                {rec.timelineMarkers.length > 3 && (
                                  <span className="px-2 py-0.5 rounded bg-slate-800 text-[10px] text-slate-300">
                                    +{rec.timelineMarkers.length - 3} more
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            /* FLAT CARD GRID MODE */
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
              {filteredRecordings.map((rec) => {
                const isContinuous = rec.recordingType === 'CONTINUOUS';
                return (
                  <div
                    key={rec.id}
                    onClick={() => handleOpenRecordingInPlayer(rec)}
                    className="group rounded-xl bg-[#0F172A] hover:bg-slate-900 border border-slate-800 hover:border-blue-500/60 transition-all overflow-hidden flex flex-col justify-between cursor-pointer shadow-md"
                  >
                    <div>
                      <div
                        className={`relative h-36 bg-gradient-to-br ${rec.sceneGradient} p-3 flex flex-col justify-between border-b border-slate-800`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span
                            className={`px-2.5 py-0.5 rounded-md text-[10px] font-bold uppercase border ${
                              isContinuous
                                ? 'bg-blue-600/80 text-white border-blue-400'
                                : 'bg-purple-600/80 text-white border-purple-400'
                            }`}
                          >
                            {isContinuous ? '24/7 Continuous' : 'AI Event Clip'}
                          </span>
                          <span className="px-2 py-0.5 rounded bg-black/70 text-slate-200 font-mono text-[11px]">
                            {formatDuration(rec.durationSec)}
                          </span>
                        </div>
                        <div className="self-center w-10 h-10 rounded-full bg-blue-600/90 flex items-center justify-center text-white">
                          <Play className="w-4 h-4 ml-0.5" />
                        </div>
                        <div className="text-[11px] font-mono text-slate-200 bg-black/65 px-2 py-1 rounded flex justify-between">
                          <span>{rec.recordingDate}</span>
                          <span>{rec.timeSlotLabel}</span>
                        </div>
                      </div>

                      <div className="p-3.5 space-y-2">
                        <div className="text-[11px] text-slate-400 truncate">
                          {rec.siteName} › {rec.floorName.split('·')[0]} › {rec.cameraName}
                        </div>
                        <h3 className="text-sm font-bold text-white">{rec.title}</h3>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* =====================================================================
          STAGE 2: DEDICATED PLAYBACK & ZOOMABLE NVR TIMELINE STUDIO
          (OPENED ONCE USER SELECTS A RECORDING, WITH SIBLING RECORDING FILMSTRIP)
          ===================================================================== */}
      {workspaceStage === 'PLAYER' && activeRecording && (
        <div className="flex-1 grid grid-cols-12 gap-0 overflow-hidden">
          {/* CENTER-LEFT (9 COLS): VIDEO PLAYER + ZOOMABLE MULTI-HOUR TIMELINE + SIBLING RECORDINGS BAR */}
          <main
            ref={playerContainerRef}
            className={
              isPlayerFullscreen
                ? 'fixed inset-0 z-50 flex flex-col bg-[#0B1220] overflow-y-auto'
                : 'col-span-12 lg:col-span-9 flex flex-col bg-[#0B1220] overflow-y-auto'
            }
          >
            {/* Top Bar: Back to Recordings Browser + Hierarchy Breadcrumb + Fullscreen */}
            <div className="px-4 py-2.5 bg-slate-950 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                {!isPlayerFullscreen && (
                  <button
                    type="button"
                    onClick={() => setWorkspaceStage('BROWSER')}
                    className="px-3 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-white font-semibold flex items-center gap-1.5 border border-slate-700 cursor-pointer mr-1"
                  >
                    <ArrowLeft className="w-3.5 h-3.5 text-blue-400" />
                    <span>All Filtered Recordings ({filteredRecordings.length})</span>
                  </button>
                )}

                <span className="px-2 py-0.5 rounded bg-indigo-500/15 text-indigo-300 border border-indigo-500/30 font-medium">
                  {activeRecording.siteName}
                </span>
                <ChevronRight className="w-3.5 h-3.5 text-slate-600" />
                <span className="px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 font-medium">
                  {activeRecording.floorName}
                </span>
                <ChevronRight className="w-3.5 h-3.5 text-slate-600" />
                <span className="px-2 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/30 font-medium">
                  {activeRecording.zoneName}
                </span>
                <ChevronRight className="w-3.5 h-3.5 text-slate-600" />
                <span className="px-2 py-0.5 rounded bg-blue-600 text-white font-semibold flex items-center gap-1">
                  <Camera className="w-3 h-3" />
                  {activeRecording.cameraName}
                </span>
              </div>

              <div className="flex items-center gap-2">
                <span
                  className={`px-2.5 py-0.5 rounded text-[11px] font-bold uppercase ${
                    activeRecording.recordingType === 'CONTINUOUS'
                      ? 'bg-blue-500/20 text-blue-300 border border-blue-500/40'
                      : 'bg-purple-500/20 text-purple-300 border border-purple-500/40'
                  }`}
                >
                  {activeRecording.recordingType === 'CONTINUOUS' ? '24/7 Continuous Stream' : 'AI Event Clip'}
                </span>

                <div className="flex items-center gap-1.5 font-mono text-[11px] text-slate-300 bg-slate-900 px-2.5 py-1 rounded border border-slate-800">
                  <Calendar className="w-3 h-3 text-blue-400" />
                  <span>{activeRecording.recordingDate}</span>
                  <span className="text-slate-600">|</span>
                  <Clock className="w-3 h-3 text-emerald-400" />
                  <span>{activeRecording.timeSlotLabel}</span>
                </div>

                <button
                  type="button"
                  onClick={handleToggleFullscreen}
                  className="px-3 py-1 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold flex items-center gap-1.5 shadow cursor-pointer"
                >
                  {isPlayerFullscreen ? (
                    <>
                      <Minimize2 className="w-3.5 h-3.5" />
                      <span>Exit Full Screen (ESC)</span>
                    </>
                  ) : (
                    <>
                      <Maximize2 className="w-3.5 h-3.5" />
                      <span>Full Screen Player</span>
                    </>
                  )}
                </button>
              </div>
            </div>

            {/* VIDEO VIEWPORT */}
            <div
              onDoubleClick={handleToggleFullscreen}
              className={`relative w-full bg-gradient-to-br ${
                activeRecording.sceneGradient
              } overflow-hidden select-none border-b border-slate-800 ${
                isPlayerFullscreen ? 'flex-1 min-h-[58vh]' : 'h-[440px]'
              }`}
            >
              <div
                className="absolute inset-0 opacity-15 pointer-events-none"
                style={{
                  backgroundImage:
                    'linear-gradient(to right, rgba(148,163,184,0.15) 1px, transparent 1px), linear-gradient(to bottom, rgba(148,163,184,0.15) 1px, transparent 1px)',
                  backgroundSize: '48px 48px'
                }}
              />

              <svg className="absolute inset-0 w-full h-full opacity-35 pointer-events-none" viewBox="0 0 800 450">
                <line x1="0" y1="360" x2="800" y2="240" stroke="#475569" strokeWidth="2" strokeDasharray="8 4" />
                <line x1="120" y1="450" x2="420" y2="140" stroke="#334155" strokeWidth="3" />
                <line x1="680" y1="450" x2="520" y2="140" stroke="#334155" strokeWidth="3" />
                <polygon
                  points="160,380 390,180 610,180 710,380"
                  fill="rgba(37, 99, 235, 0.08)"
                  stroke="#3B82F6"
                  strokeWidth="1.5"
                  strokeDasharray="6 4"
                />
                <text x="175" y="365" fill="#60A5FA" fontSize="11" fontFamily="monospace">
                  {activeRecording.floorName.toUpperCase()} · {activeRecording.zoneName.toUpperCase()}
                </text>
              </svg>

              {/* Top-Left OSD Timestamp */}
              <div className="absolute top-3 left-3 flex flex-col gap-1.5 z-10">
                <div className="bg-black/75 backdrop-blur-md border border-slate-700/80 px-3 py-1 rounded text-xs font-mono text-slate-200 flex items-center gap-2">
                  <span className="w-2 h-2 rounded-full bg-emerald-400" />
                  <span>{activeRecording.title}</span>
                  <span className="text-slate-500">·</span>
                  <span className="text-blue-400 font-bold">{formatDuration(currentTimeSec)}</span>
                  <span className="text-slate-400">/ {formatDuration(activeRecording.durationSec)}</span>
                </div>
              </div>

              {/* Top-Right OSD Controls */}
              <div className="absolute top-3 right-3 flex items-center gap-2 z-10">
                <button
                  type="button"
                  onClick={() => setShowAiBboxOverlay((v) => !v)}
                  className={`px-2.5 py-1 rounded text-[11px] font-medium border backdrop-blur-md flex items-center gap-1.5 cursor-pointer ${
                    showAiBboxOverlay
                      ? 'bg-blue-600/80 text-white border-blue-400'
                      : 'bg-black/70 text-slate-300 border-slate-700'
                  }`}
                >
                  <Sparkles className="w-3 h-3" />
                  <span>AI Overlay: {showAiBboxOverlay ? 'ON' : 'OFF'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setIsLivePopupOpen(true);
                    setLivePopupMinimized(false);
                  }}
                  className="px-2.5 py-1 rounded text-[11px] font-semibold bg-red-600/80 hover:bg-red-500 text-white border border-red-400 backdrop-blur-md flex items-center gap-1.5 cursor-pointer"
                >
                  <Radio className="w-3 h-3" />
                  <span>Pop-Out Live Feed</span>
                </button>

                <button
                  type="button"
                  onClick={handleToggleFullscreen}
                  className="px-2.5 py-1 rounded text-[11px] font-semibold bg-black/75 hover:bg-blue-600 text-white border border-slate-700 backdrop-blur-md flex items-center gap-1.5 cursor-pointer"
                >
                  {isPlayerFullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
                  <span>{isPlayerFullscreen ? 'Minimize' : 'Expand Screen'}</span>
                </button>
              </div>

              {/* Dynamic AI Bounding Box Overlay */}
              {showAiBboxOverlay && displayedMarker && displayedMarker.bbox && (
                <div
                  onClick={() => setActiveAlertDrawer(displayedMarker)}
                  style={{
                    left: `${displayedMarker.bbox.x}%`,
                    top: `${displayedMarker.bbox.y}%`,
                    width: `${displayedMarker.bbox.w}%`,
                    height: `${displayedMarker.bbox.h}%`
                  }}
                  className={`absolute border-2 rounded cursor-pointer transition-all duration-300 ${
                    activePlayheadMarker
                      ? 'border-red-500 bg-red-500/15 shadow-[0_0_20px_rgba(239,68,68,0.35)]'
                      : 'border-amber-400/80 bg-amber-400/10'
                  }`}
                >
                  <div
                    className={`absolute -top-6 left-0 px-2 py-0.5 rounded text-[10px] font-mono font-bold whitespace-nowrap flex items-center gap-1.5 shadow ${
                      activePlayheadMarker ? 'bg-red-600 text-white' : 'bg-amber-500 text-slate-950'
                    }`}
                  >
                    <span>{displayedMarker.bbox.label}</span>
                    <span className="underline text-[9px] opacity-90">Inspect Alert</span>
                  </div>
                </div>
              )}

              {/* Bottom Alert Banner inside Video Player */}
              {displayedMarker && (
                <div className="absolute bottom-3 left-3 right-3 bg-slate-950/90 backdrop-blur-md border border-slate-800 rounded-lg p-2.5 flex items-center justify-between gap-3 z-10">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span
                      className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase border shrink-0 ${
                        SEVERITY_CONFIG[displayedMarker.severity].badge
                      }`}
                    >
                      {displayedMarker.severity}
                    </span>
                    <div className="truncate">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-semibold text-white truncate">
                          {displayedMarker.eventType}
                        </span>
                        <span className="text-[11px] font-mono text-blue-400">
                          ({displayedMarker.alertId})
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-400 truncate">{displayedMarker.description}</p>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => setActiveAlertDrawer(displayedMarker)}
                    className="shrink-0 px-3 py-1.5 rounded-md bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold flex items-center gap-1.5 shadow cursor-pointer"
                  >
                    <span>Alert Detail</span>
                    <ExternalLink className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
            </div>

            {/* ZOOMABLE & SCROLLABLE MULTI-HOUR TIMELINE */}
            <div className="p-4 bg-[#0F172A] border-b border-slate-800 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setIsPlaying((p) => !p)}
                    className="w-8 h-8 rounded-lg bg-blue-600 hover:bg-blue-500 text-white flex items-center justify-center shadow cursor-pointer"
                  >
                    {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 ml-0.5" />}
                  </button>

                  <button
                    type="button"
                    onClick={() => jumpToAdjacentMarker('PREV')}
                    className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs flex items-center gap-1 border border-slate-700 cursor-pointer"
                  >
                    <SkipBack className="w-3.5 h-3.5" />
                    <span>Prev Event</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => jumpToAdjacentMarker('NEXT')}
                    className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs flex items-center gap-1 border border-slate-700 cursor-pointer"
                  >
                    <span>Next Event</span>
                    <SkipForward className="w-3.5 h-3.5" />
                  </button>

                  <div className="flex items-center bg-slate-900 border border-slate-800 rounded-lg p-0.5 ml-1">
                    {[0.5, 1, 2, 4, 8, 16].map((spd) => (
                      <button
                        key={spd}
                        type="button"
                        onClick={() => setPlaybackSpeed(spd)}
                        className={`px-2 py-1 rounded text-[11px] font-mono cursor-pointer ${
                          playbackSpeed === spd ? 'bg-blue-600 text-white font-bold' : 'text-slate-400 hover:text-white'
                        }`}
                      >
                        {spd}x
                      </button>
                    ))}
                  </div>
                </div>

                {/* TIMELINE WINDOW PRESETS + ZOOM */}
                <div className="flex flex-wrap items-center gap-2">
                  <div className="flex items-center bg-slate-900 border border-slate-800 rounded-lg p-0.5 text-[11px]">
                    <span className="text-slate-400 px-2 font-medium">Timeline Zoom:</span>
                    {[
                      { label: 'Full', zoom: 1 },
                      { label: '12h', zoom: 2 },
                      { label: '6h', zoom: 4 },
                      { label: '2h', zoom: 12 },
                      { label: '1h', zoom: 24 },
                      { label: '30m', zoom: 48 }
                    ].map((span) => (
                      <button
                        key={span.label}
                        type="button"
                        onClick={() => handleSetTimelineZoom(span.zoom)}
                        className={`px-2 py-0.5 rounded font-mono cursor-pointer transition-colors ${
                          timelineZoom === span.zoom
                            ? 'bg-blue-600 text-white font-bold'
                            : 'text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        {span.label}
                      </button>
                    ))}
                  </div>

                  <div className="flex items-center gap-1 bg-slate-900 border border-slate-800 rounded-lg px-2 py-1 text-xs">
                    <button
                      type="button"
                      onClick={() => handleSetTimelineZoom(Math.max(1, Math.floor(timelineZoom / 2)))}
                      className="text-slate-400 hover:text-white cursor-pointer"
                    >
                      <ZoomOut className="w-3.5 h-3.5" />
                    </button>
                    <span className="text-[11px] font-mono text-blue-400 font-bold px-1">{timelineZoom}x</span>
                    <button
                      type="button"
                      onClick={() => handleSetTimelineZoom(Math.min(48, timelineZoom * 2))}
                      className="text-slate-400 hover:text-white cursor-pointer"
                    >
                      <ZoomIn className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </div>

              {/* Scrollable Timeline Scrubber */}
              <div className="relative pt-1 select-none">
                <div
                  ref={timelineViewportRef}
                  onWheel={(e) => {
                    if (e.ctrlKey || e.metaKey || Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
                      e.preventDefault();
                      const nextZ = e.deltaY < 0 ? Math.min(48, timelineZoom * 1.5) : Math.max(1, timelineZoom / 1.5);
                      handleSetTimelineZoom(Math.round(nextZ * 10) / 10);
                    }
                  }}
                  className="w-full overflow-x-auto rounded-lg border border-slate-800 bg-slate-950 pb-1"
                >
                  <div
                    ref={timelineTrackRef}
                    onMouseDown={(e) => {
                      setIsScrubbing(true);
                      seekFromClientX(e.clientX);
                    }}
                    style={{ width: `${timelineZoom * 100}%`, minWidth: '100%' }}
                    className="relative h-16 cursor-ew-resize select-none"
                  >
                    <div className="absolute top-0 inset-x-0 h-5 border-b border-slate-800/90 pointer-events-none">
                      {timelineTicks.map((t, idx) => (
                        <div
                          key={idx}
                          style={{ left: `${t.ratioPct}%` }}
                          className="absolute top-0 bottom-0 flex flex-col items-start"
                        >
                          <div className="h-2 border-l border-slate-700" />
                          <span className="text-[9px] font-mono text-slate-400 pl-1 -mt-0.5 whitespace-nowrap">
                            {t.label}
                          </span>
                        </div>
                      ))}
                    </div>

                    <div className="absolute top-6 bottom-2 inset-x-0 bg-blue-950/35 border-y border-blue-500/20" />

                    <div
                      style={{ width: `${(currentTimeSec / activeRecording.durationSec) * 100}%` }}
                      className="absolute top-6 bottom-2 left-0 bg-blue-600/25 pointer-events-none"
                    />

                    {activeRecording.timelineMarkers.map((marker) => {
                      const leftPct = (marker.offsetSec / activeRecording.durationSec) * 100;
                      const rawWidthPct = (marker.durationSec / activeRecording.durationSec) * 100;
                      const widthPct = Math.max(0.35 / timelineZoom, rawWidthPct);
                      const sev = SEVERITY_CONFIG[marker.severity];
                      const isSelected = selectedMarker?.id === marker.id;

                      return (
                        <button
                          key={marker.id}
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setCurrentTimeSec(marker.offsetSec);
                            setSelectedMarker(marker);
                          }}
                          style={{ left: `${leftPct}%`, width: `${widthPct}%`, minWidth: '8px' }}
                          className={`absolute top-6 bottom-2 rounded-sm transition-transform cursor-pointer ${
                            sev.barColor
                          } ${
                            isSelected
                              ? 'ring-2 ring-white z-10 scale-y-110 shadow-lg'
                              : 'opacity-90 hover:opacity-100 hover:scale-y-105'
                          }`}
                          title={`${marker.occurredAt} · ${marker.eventType}`}
                        />
                      );
                    })}

                    <div
                      style={{ left: `${(currentTimeSec / activeRecording.durationSec) * 100}%` }}
                      className="absolute inset-y-0 w-0.5 bg-white shadow-[0_0_10px_#fff] z-20 pointer-events-none"
                    >
                      <div className="w-3 h-3 rounded-full bg-white border-2 border-blue-600 -translate-x-[5px] mt-1" />
                    </div>
                  </div>
                </div>
              </div>

              {/* Event Marker Pills */}
              <div className="flex items-center gap-2 overflow-x-auto pb-1">
                <span className="text-[11px] text-slate-400 shrink-0 font-medium">Events in this Recording:</span>
                {activeRecording.timelineMarkers.map((marker) => {
                  const isSelected = selectedMarker?.id === marker.id;
                  const sev = SEVERITY_CONFIG[marker.severity];
                  return (
                    <button
                      key={marker.id}
                      type="button"
                      onClick={() => {
                        setCurrentTimeSec(marker.offsetSec);
                        setSelectedMarker(marker);
                        scrollToTimeSec(marker.offsetSec);
                      }}
                      className={`px-2.5 py-1 rounded-md text-xs border flex items-center gap-1.5 shrink-0 transition-all cursor-pointer ${
                        isSelected
                          ? `${sev.badge} ring-1 ring-current font-semibold`
                          : 'bg-slate-900 border-slate-800 text-slate-300 hover:border-slate-700'
                      }`}
                    >
                      <span className={`w-2 h-2 rounded-full ${sev.barColor}`} />
                      <span className="font-mono text-[11px]">{marker.occurredAt}</span>
                      <span className="truncate max-w-[160px]">{marker.eventType}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* HORIZONTAL SIBLING RECORDINGS SWITCHER (ALL CONTINUOUS & AI CLIPS FOR THIS CAMERA) */}
            <div className="p-4 bg-slate-950/90 space-y-2.5">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Film className="w-4 h-4 text-blue-400" />
                  <h3 className="text-xs font-bold uppercase tracking-wider text-slate-200">
                    All Recordings on {activeRecording.cameraName} ({siblingRecordingsForActiveCam.length})
                  </h3>
                  <span className="text-[11px] text-slate-400">
                    Switch between Continuous Streams and extracted AI Event Clips for this camera without leaving the player
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setWorkspaceStage('BROWSER')}
                  className="text-xs text-blue-400 hover:underline cursor-pointer"
                >
                  View All Cameras →
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                {siblingRecordingsForActiveCam.map((sib) => {
                  const isCurrent = sib.id === activeRecording.id;
                  const isCont = sib.recordingType === 'CONTINUOUS';
                  return (
                    <button
                      key={sib.id}
                      type="button"
                      onClick={() => handleOpenRecordingInPlayer(sib)}
                      className={`text-left p-3 rounded-xl border transition-all cursor-pointer flex flex-col justify-between gap-2 ${
                        isCurrent
                          ? 'bg-blue-600/20 border-blue-500 ring-1 ring-blue-400'
                          : 'bg-slate-900/80 border-slate-800 hover:border-slate-700'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                            isCont
                              ? 'bg-blue-500/20 text-blue-300 border border-blue-500/30'
                              : 'bg-purple-500/20 text-purple-300 border border-purple-500/30'
                          }`}
                        >
                          {isCont ? '24/7 Continuous' : 'AI Event Clip'}
                        </span>
                        <span className="text-[10px] font-mono text-slate-400">{sib.recordingDate}</span>
                      </div>
                      <div className="text-xs font-bold text-white truncate">{sib.title}</div>
                      <div className="flex items-center justify-between text-[11px] font-mono text-slate-400">
                        <span>{sib.timeSlotLabel}</span>
                        <span className="text-emerald-400">{sib.timelineMarkers.length} events</span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          </main>

          {/* RIGHT COLUMN (3 COLS): MAPPED AI ALERT INSPECTOR & ACTIONS */}
          <aside className="col-span-12 lg:col-span-3 border-l border-slate-800/80 bg-[#0F172A]/60 flex flex-col p-4 space-y-4 overflow-y-auto">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wider text-blue-400 flex items-center gap-1.5">
                <ShieldAlert className="w-4 h-4" />
                Mapped Alert Inspector
              </span>
              {displayedMarker && (
                <span className="text-xs font-mono px-2 py-0.5 rounded bg-slate-800 text-slate-300 border border-slate-700">
                  {displayedMarker.alertId}
                </span>
              )}
            </div>

            {displayedMarker ? (
              <div className="bg-slate-900/90 border border-slate-800 rounded-xl p-4 space-y-3.5">
                <div>
                  <span
                    className={`inline-block text-[10px] font-bold px-2 py-0.5 rounded border mb-1.5 ${
                      SEVERITY_CONFIG[displayedMarker.severity].badge
                    }`}
                  >
                    {displayedMarker.severity} SEVERITY · {displayedMarker.status}
                  </span>
                  <h3 className="text-base font-bold text-white leading-snug">{displayedMarker.eventType}</h3>
                </div>

                <p className="text-xs text-slate-300 leading-relaxed">{displayedMarker.description}</p>

                <div className="grid grid-cols-2 gap-2.5 text-xs bg-slate-950/70 p-3 rounded-lg border border-slate-800/80">
                  <div className="col-span-2 border-b border-slate-800 pb-2">
                    <span className="text-slate-500 block text-[11px]">Camera & Location</span>
                    <span className="text-slate-200 font-medium">
                      {activeRecording.cameraName} ({activeRecording.floorName.split('·')[0]})
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500 block text-[11px]">AI Model</span>
                    <span className="text-slate-200 font-medium">{displayedMarker.aiModel}</span>
                  </div>
                  <div>
                    <span className="text-slate-500 block text-[11px]">Confidence</span>
                    <span className="text-emerald-400 font-mono font-semibold">{displayedMarker.confidence}%</span>
                  </div>
                  <div className="col-span-2">
                    <span className="text-slate-500 block text-[11px]">Event Timestamp</span>
                    <span className="text-blue-400 font-mono">
                      {activeRecording.recordingDate} · {displayedMarker.occurredAt}
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => handleUpdateAlertStatus(displayedMarker.alertId, 'ACKNOWLEDGED')}
                    className="flex-1 py-2 px-3 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-medium text-slate-200 border border-slate-700 cursor-pointer"
                  >
                    Acknowledge
                  </button>
                  <button
                    type="button"
                    onClick={() => handleUpdateAlertStatus(displayedMarker.alertId, 'RESOLVED')}
                    className="flex-1 py-2 px-3 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/30 text-xs font-medium text-emerald-300 border border-emerald-500/30 cursor-pointer"
                  >
                    Resolve
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => setActiveAlertDrawer(displayedMarker)}
                  className="w-full py-2.5 px-3 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold flex items-center justify-center gap-1.5 shadow-md cursor-pointer"
                >
                  <span>Open Full Alert Audit Trail</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </button>
              </div>
            ) : null}

            {/* Recording Actions */}
            <div className="pt-4 border-t border-slate-800 space-y-2 mt-auto">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => showToast(`Downloading MP4 (${activeRecording.title})...`)}
                  className="flex-1 py-2 px-3 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium flex items-center justify-center gap-1.5 border border-slate-700 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Export MP4 Clip</span>
                </button>
                <button
                  type="button"
                  onClick={() => setDeleteTarget(activeRecording)}
                  className="py-2 px-3 rounded-lg bg-slate-800 hover:bg-red-950/60 text-slate-400 hover:text-red-300 text-xs border border-slate-700 cursor-pointer"
                  title="Delete Recording"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            </div>
          </aside>
        </div>
      )}

      {/* TRULY FLOATING & DRAGGABLE PICTURE-IN-PICTURE LIVE CAMERA STREAM POPUP */}
      {isLivePopupOpen && activeRecording && (
        <aside
          style={{
            left: `${popupCoords.x}px`,
            top: `${popupCoords.y}px`
          }}
          className={`fixed z-50 bg-slate-950/95 backdrop-blur-md border-2 border-red-500/80 rounded-xl shadow-[0_20px_50px_rgba(0,0,0,0.85)] overflow-hidden select-none ${
            livePopupMinimized ? 'w-80' : 'w-[410px]'
          } ${isDraggingPopup ? 'ring-2 ring-white cursor-grabbing' : ''}`}
        >
          <div
            onMouseDown={(e) => handleStartDragPopup(e.clientX, e.clientY)}
            onTouchStart={(e) => {
              if (e.touches[0]) handleStartDragPopup(e.touches[0].clientX, e.touches[0].clientY);
            }}
            className="px-3 py-2 bg-gradient-to-r from-slate-900 via-red-950/40 to-slate-900 border-b border-slate-800 flex items-center justify-between cursor-grab active:cursor-grabbing"
          >
            <div className="flex items-center gap-2 min-w-0">
              <Move className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              <span className="w-2 h-2 rounded-full bg-red-500 animate-ping shrink-0" />
              <div className="truncate">
                <span className="text-xs font-bold text-white block truncate">
                  LIVE · {activeRecording.cameraName}
                </span>
                <span className="text-[10px] text-slate-400 font-mono block truncate">
                  {activeRecording.floorName.split('·')[0]} › {activeRecording.zoneName.split('·')[0]} (Drag Header)
                </span>
              </div>
            </div>

            <div
              onMouseDown={(e) => e.stopPropagation()}
              className="flex items-center gap-1 shrink-0"
            >
              <button
                type="button"
                onClick={() => setLiveStreamQuality((q) => (q === 'HD' ? 'SD' : 'HD'))}
                className="px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-[10px] font-mono text-blue-300 border border-slate-700 cursor-pointer"
              >
                {liveStreamQuality}
              </button>
              <button
                type="button"
                onClick={() => setLivePopupMinimized((m) => !m)}
                className="p-1 text-slate-400 hover:text-white cursor-pointer"
              >
                {livePopupMinimized ? <Maximize2 className="w-3.5 h-3.5" /> : <Minimize2 className="w-3.5 h-3.5" />}
              </button>
              <button
                type="button"
                onClick={() => setIsLivePopupOpen(false)}
                className="p-1 text-slate-400 hover:text-red-400 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {!livePopupMinimized && (
            <div className="p-3 space-y-2.5">
              <div className="relative aspect-video bg-gradient-to-br from-slate-900 via-slate-950 to-indigo-950 rounded-lg overflow-hidden border border-slate-800 flex items-center justify-center">
                <div className="absolute top-2 left-2 bg-red-600 text-white text-[10px] font-bold px-2 py-0.5 rounded flex items-center gap-1">
                  <Radio className="w-3 h-3" />
                  <span>LIVE FEED</span>
                </div>
                <div className="absolute top-2 right-2 bg-black/70 text-emerald-400 text-[10px] font-mono px-2 py-0.5 rounded border border-slate-800">
                  30 FPS · LIVE
                </div>
                <div className="text-center px-4">
                  <Camera className="w-8 h-8 text-red-400/80 mx-auto mb-1 animate-pulse" />
                  <p className="text-xs font-semibold text-slate-200">{activeRecording.cameraName}</p>
                  <p className="text-[10px] text-slate-400 font-mono mt-0.5">
                    {activeRecording.siteName} › {activeRecording.floorName.split('·')[0]}
                  </p>
                </div>
              </div>

              <div className="flex items-center justify-between text-xs">
                <span className="text-[10px] text-slate-400 font-mono">
                  Drag header to position anywhere
                </span>
                <button
                  type="button"
                  onClick={() => showToast(`Captured live snapshot from ${activeRecording.cameraId}`)}
                  className="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 text-[11px] cursor-pointer"
                >
                  Snapshot
                </button>
              </div>
            </div>
          )}
        </aside>
      )}

      {/* STORAGE ABSTRACTION & AI SERVICE CONTRACT MODAL (FOR ENGINEERS) */}
      {showAiContractModal && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-[#0F172A] border border-slate-800 rounded-xl max-w-2xl w-full p-6 space-y-4 shadow-2xl max-h-[88vh] overflow-y-auto">
            <div className="flex items-start justify-between border-b border-slate-800 pb-3">
              <div>
                <span className="text-[11px] font-bold uppercase px-2 py-0.5 rounded bg-indigo-500/20 text-indigo-300 border border-indigo-500/30">
                  Backend Architecture Note (Hidden from Operator UI)
                </span>
                <h2 className="text-base font-bold text-white mt-1.5">
                  Storage-Agnostic Driver & AI Service Contract
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setShowAiContractModal(false)}
                className="p-1.5 rounded-lg bg-slate-800 text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3 text-xs text-slate-300 leading-relaxed">
              <p>
                The UI abstracts away all storage technicalities so the operator only sees <strong>Cameras, Continuous Streams, and AI Event Clips</strong>. Under the hood, <code className="text-indigo-300">recordings-service</code> uses a unified <code className="text-indigo-300">RecordingStorageDriver</code> interface that supports local disks (HDD/SSD mounted directly on the host machine), NVR/NAS volumes, or cloud buckets transparently:
              </p>

              <pre className="bg-slate-950 border border-slate-800 rounded-lg p-3.5 font-mono text-[11px] text-emerald-300 overflow-x-auto">
{`// Backend-Only Pluggable Storage Driver (Not exposed in Operator UI)
export type StorageBackendType =
  | 'LOCAL_FS_DISK'   // Direct HDD / SSD / NVMe mount on host machine (/var/lib/veyviz/recordings)
  | 'ONPREM_NAS_SMB'  // Mounted network share or NFS/SMB volume
  | 'DVR_NVR_RTSP'    // Hikvision / CP Plus / ONVIF NVR playback bridge
  | 'CLOUD_OBJECT';   // S3 / GCS / Backblaze B2 compatible object store

export interface RecordingStorageDriver {
  resolvePlaybackStreamUrl(recordingId: string): Promise<{ streamUrl: string; mimeType: string }>;
  writeSegment(stream: ReadableStream, meta: SegmentMetadata): Promise<string>;
  deleteRecording(recordingId: string): Promise<void>;
}`}
              </pre>
            </div>

            <div className="flex justify-end pt-2">
              <button
                type="button"
                onClick={() => setShowAiContractModal(false)}
                className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* SLIDE-OVER FULL ALERT DETAIL DRAWER */}
      {activeAlertDrawer && (
        <div className="fixed inset-0 z-50 bg-black/65 backdrop-blur-sm flex justify-end">
          <div className="w-full max-w-lg bg-[#0F172A] border-l border-slate-800 h-full flex flex-col justify-between overflow-y-auto p-6 shadow-2xl">
            <div className="space-y-5">
              <div className="flex items-start justify-between border-b border-slate-800 pb-4">
                <div>
                  <div className="flex items-center gap-2">
                    <span
                      className={`text-xs font-bold px-2.5 py-0.5 rounded border ${
                        SEVERITY_CONFIG[activeAlertDrawer.severity].badge
                      }`}
                    >
                      {activeAlertDrawer.severity} ALERT
                    </span>
                    <span className="text-xs font-mono text-blue-400">{activeAlertDrawer.alertId}</span>
                  </div>
                  <h2 className="text-lg font-bold text-white mt-2">{activeAlertDrawer.eventType}</h2>
                  <p className="text-xs text-slate-400 mt-0.5">
                    {activeRecording.siteName} › {activeRecording.floorName} › {activeRecording.zoneName} ›{' '}
                    <span className="text-white font-semibold">{activeRecording.cameraName}</span>
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveAlertDrawer(null)}
                  className="p-1.5 rounded-lg bg-slate-800 text-slate-400 hover:text-white cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="bg-slate-900 border border-slate-800 rounded-xl p-4 space-y-3 text-xs">
                <p className="text-slate-200 leading-relaxed">{activeAlertDrawer.description}</p>
                <div className="grid grid-cols-2 gap-3 pt-2 border-t border-slate-800">
                  <div>
                    <span className="text-slate-500 block">Date & Time</span>
                    <span className="text-white font-mono">
                      {activeRecording.recordingDate} {activeAlertDrawer.occurredAt}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500 block">Status</span>
                    <span className="text-emerald-400 font-semibold">{activeAlertDrawer.status}</span>
                  </div>
                  <div>
                    <span className="text-slate-500 block">Floor & Zone</span>
                    <span className="text-slate-200">
                      {activeRecording.floorName.split('·')[0]} / {activeRecording.zoneName.split('·')[0]}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500 block">AI Confidence</span>
                    <span className="text-emerald-400 font-mono">{activeAlertDrawer.confidence}%</span>
                  </div>
                </div>
              </div>
            </div>

            <div className="pt-4 border-t border-slate-800 flex items-center justify-between">
              <button
                type="button"
                onClick={() => {
                  setCurrentTimeSec(activeAlertDrawer.offsetSec);
                  setActiveAlertDrawer(null);
                  setIsPlaying(true);
                }}
                className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold cursor-pointer"
              >
                Replay from Event Timestamp ({formatDuration(activeAlertDrawer.offsetSec)})
              </button>
              <button
                type="button"
                onClick={() => setActiveAlertDrawer(null)}
                className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold cursor-pointer"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}

      {/* DELETE CONFIRMATION MODAL */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-[#0F172A] border border-slate-800 rounded-xl max-w-md w-full p-5 space-y-4 shadow-2xl">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-full bg-red-500/15 border border-red-500/30 flex items-center justify-center text-red-400">
                <Trash2 className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-white">Delete Recording?</h3>
                <p className="text-xs text-slate-400">
                  {deleteTarget.title} · {deleteTarget.cameraName}
                </p>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="px-3.5 py-1.5 rounded-lg bg-slate-800 text-slate-300 text-xs font-medium cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmDelete}
                className="px-3.5 py-1.5 rounded-lg bg-red-600 hover:bg-red-500 text-white text-xs font-semibold cursor-pointer"
              >
                Confirm Delete
              </button>
            </div>
          </div>
        </div>
      )}

      {/* COMMAND PALETTE MODAL (⌘K) */}
      {isCommandPaletteOpen && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-start justify-center pt-20 p-4">
          <div className="bg-[#0F172A] border border-slate-700 rounded-xl max-w-xl w-full shadow-2xl overflow-hidden">
            <div className="p-3.5 border-b border-slate-800 flex items-center gap-2.5 bg-slate-950">
              <Search className="w-4 h-4 text-blue-400 shrink-0" />
              <input
                type="text"
                autoFocus
                value={hierarchySearch}
                onChange={(e) => setHierarchySearch(e.target.value)}
                placeholder="Type any Site, Floor, Zone, or Camera name..."
                className="w-full bg-transparent text-xs text-white placeholder:text-slate-500 outline-none"
              />
              <button
                type="button"
                onClick={() => setIsCommandPaletteOpen(false)}
                className="px-2 py-0.5 rounded bg-slate-800 text-[10px] text-slate-400 hover:text-white cursor-pointer"
              >
                ESC
              </button>
            </div>

            <div className="p-2 max-h-80 overflow-y-auto divide-y divide-slate-800/60">
              {availableCameras.map((cam) => (
                <button
                  key={cam.cameraId}
                  type="button"
                  onClick={() => {
                    handleSelectHierarchyScope({
                      siteId: cam.siteId,
                      floorId: cam.floorId,
                      zoneId: cam.zoneId,
                      cameraId: cam.cameraId
                    });
                    setIsCommandPaletteOpen(false);
                  }}
                  className="w-full text-left p-2.5 hover:bg-blue-600/15 rounded-lg flex items-center justify-between gap-3 cursor-pointer"
                >
                  <div>
                    <div className="text-xs font-bold text-white flex items-center gap-2">
                      <Camera className="w-3.5 h-3.5 text-blue-400" />
                      <span>{cam.cameraName}</span>
                      <span className="text-[10px] font-mono text-blue-400">({cam.cameraId})</span>
                    </div>
                    <p className="text-[11px] text-slate-400 mt-0.5">
                      {cam.siteName} › {cam.floorName} › {cam.zoneName}
                    </p>
                  </div>
                  <span className="px-2 py-0.5 rounded bg-slate-800 text-[10px] font-mono text-emerald-400 border border-slate-700">
                    {cam.recCount} recordings · {cam.alertCount} alerts
                  </span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* TOAST NOTIFICATION */}
      {toastMessage && (
        <div className="fixed bottom-5 left-1/2 -translate-x-1/2 z-50 bg-slate-900 border border-blue-500/50 text-white px-4 py-2 rounded-lg shadow-xl text-xs flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-400" />
          <span>{toastMessage}</span>
        </div>
      )}
    </div>
  );
}