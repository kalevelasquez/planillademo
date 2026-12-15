import type { ComponentType } from 'react';
import type { NavIconKey } from './navSections';
import LayoutDashboard from 'lucide-react/dist/esm/icons/layout-dashboard';
import ShoppingCart from 'lucide-react/dist/esm/icons/shopping-cart';
import Truck from 'lucide-react/dist/esm/icons/truck';
import Package from 'lucide-react/dist/esm/icons/package';
import Users from 'lucide-react/dist/esm/icons/users';
import UserCheck from 'lucide-react/dist/esm/icons/user-check';
import Shield from 'lucide-react/dist/esm/icons/shield';
import History from 'lucide-react/dist/esm/icons/history';
import Settings from 'lucide-react/dist/esm/icons/settings';
import BarChart3 from 'lucide-react/dist/esm/icons/bar-chart-3';
import Activity from 'lucide-react/dist/esm/icons/activity';
import Palette from 'lucide-react/dist/esm/icons/palette';
import CalendarClock from 'lucide-react/dist/esm/icons/calendar-clock';
import Clock8 from 'lucide-react/dist/esm/icons/clock-8';
import Wallet from 'lucide-react/dist/esm/icons/wallet';
import Wallet2 from 'lucide-react/dist/esm/icons/wallet-2';
import HeartPulse from 'lucide-react/dist/esm/icons/heart-pulse';
import HandCoins from 'lucide-react/dist/esm/icons/hand-coins';
import Landmark from 'lucide-react/dist/esm/icons/landmark';
import CalendarRange from 'lucide-react/dist/esm/icons/calendar-range';
import CalendarOff from 'lucide-react/dist/esm/icons/calendar-off';
import Gift from 'lucide-react/dist/esm/icons/gift';
import Calculator from 'lucide-react/dist/esm/icons/calculator';
import FileSpreadsheet from 'lucide-react/dist/esm/icons/file-spreadsheet';
import ClipboardList from 'lucide-react/dist/esm/icons/clipboard-list';
import ClipboardCheck from 'lucide-react/dist/esm/icons/clipboard-check';
import ShieldCheck from 'lucide-react/dist/esm/icons/shield-check';
import Bot from 'lucide-react/dist/esm/icons/bot';
import Layers from 'lucide-react/dist/esm/icons/layers';
import FolderClock from 'lucide-react/dist/esm/icons/folder-clock';

type IconComponent = ComponentType<{ size?: number; className?: string }>;

/** Clave de icono (navSections) -> componente lucide. Mantiene el builder libre de JSX. */
export const NAV_ICONS: Record<NavIconKey, IconComponent> = {
    'home': LayoutDashboard,
    'cart': ShoppingCart,
    'truck': Truck,
    'package': Package,
    'users': Users,
    'user-check': UserCheck,
    'shield': Shield,
    'history': History,
    'settings': Settings,
    'bar-chart': BarChart3,
    'activity': Activity,
    'palette': Palette,
    'calendar-clock': CalendarClock,
    'clock': Clock8,
    'wallet': Wallet,
    'wallet-2': Wallet2,
    'heart-pulse': HeartPulse,
    'hand-coins': HandCoins,
    'landmark': Landmark,
    'calendar-range': CalendarRange,
    'calendar-off': CalendarOff,
    'gift': Gift,
    'calculator': Calculator,
    'file-spreadsheet': FileSpreadsheet,
    'clipboard-list': ClipboardList,
    'clipboard-check': ClipboardCheck,
    'shield-check': ShieldCheck,
    'bot': Bot,
    'layers': Layers,
    'folder-clock': FolderClock,
};
