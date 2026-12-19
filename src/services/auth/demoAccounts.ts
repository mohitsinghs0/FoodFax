import { AuthUser, OwnerBusinessContext } from '../../types';

export const DEMO_CUSTOMER: AuthUser = {
  id: 'demo-customer-001',
  fullName: 'Demo Customer',
  name: 'Demo Customer',
  phone: '+91 98765 43210',
  email: 'customer@foodflow.demo',
  role: 'customer',
  isActive: true,
  profileCompleted: true,
  latitude: 19.3515,
  longitude: 72.8525,
  area: 'Naigaon East',
  city: 'Naigaon / Vasai (MMR)',
  createdAt: '2026-01-01T00:00:00.000Z',
  isDemo: true,
};

export const DEMO_OWNER: AuthUser = {
  id: 'demo-owner-001',
  fullName: 'Demo Owner (Ramesh Sharma)',
  name: 'Demo Owner (Ramesh Sharma)',
  phone: '+91 98200 12345',
  email: 'owner@foodflow.demo',
  role: 'owner',
  shopId: 'sharma-vada-pav',
  isActive: true,
  profileCompleted: true,
  latitude: 19.3515,
  longitude: 72.8525,
  area: 'Naigaon East',
  city: 'Naigaon / Vasai (MMR)',
  createdAt: '2026-01-01T00:00:00.000Z',
  isDemo: true,
};

export const DEMO_SHOP: OwnerBusinessContext = {
  id: 'sharma-vada-pav',
  name: 'Sharma Vada Pav',
  ownerId: 'demo-owner-001',
  phone: '+91 98200 12345',
  address: 'Gate 2, Andheri West Metro Station, Mumbai',
  stallType: 'Thela / Food Stall',
  isOpen: true,
  image: 'https://images.unsplash.com/photo-1601050690597-df0568f70950?auto=format&fit=crop&w=800&q=80',
  rating: 4.8,
  latitude: 19.1197,
  longitude: 72.8464,
};

export const DEMO_PASSWORD = 'demo123';
