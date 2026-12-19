import { AuthUser, OwnerBusinessContext } from '../types';
import { DEMO_CUSTOMER, DEMO_OWNER, DEMO_PASSWORD, DEMO_SHOP } from './auth/demoAccounts';
import { authOperations } from './auth/authOperations';
import { sessionAuth } from './auth/sessionAuth';
import { validateEmailOrPhoneInput, validatePasswordFormat } from './auth/validators';

export {
  DEMO_CUSTOMER,
  DEMO_OWNER,
  DEMO_PASSWORD,
  DEMO_SHOP,
  validateEmailOrPhoneInput,
  validatePasswordFormat,
  sessionAuth,
  authOperations,
};

class AuthService {
  public subscribe(callback: (user: AuthUser | null, business: OwnerBusinessContext | null) => void): () => void {
    return sessionAuth.subscribe(callback);
  }

  public isAuthenticated(): boolean {
    return sessionAuth.isAuthenticated();
  }

  public getCurrentUser(): AuthUser | null {
    return sessionAuth.getCurrentUser();
  }

  public getCurrentBusiness(): OwnerBusinessContext | null {
    return sessionAuth.getCurrentBusiness();
  }

  public fetchOwnerShop(ownerId: string, shopId?: string): Promise<OwnerBusinessContext | null> {
    return sessionAuth.fetchOwnerShop(ownerId, shopId);
  }

  public refreshSession(): Promise<{ user: AuthUser | null; business: OwnerBusinessContext | null }> {
    return sessionAuth.refreshSession();
  }

  public logout(): Promise<void> {
    return sessionAuth.logout();
  }

  public signInWithGoogle(
    intendedRole: 'customer' | 'owner' = 'customer'
  ): Promise<{ user: AuthUser; isNewUser: boolean; business?: OwnerBusinessContext }> {
    return authOperations.signInWithGoogle(intendedRole);
  }

  public login(credentials: {
    emailOrPhone: string;
    password?: string;
  }): Promise<{ user: AuthUser; business?: OwnerBusinessContext }> {
    return authOperations.login(credentials);
  }

  public loginAsDemoCustomer(): Promise<AuthUser> {
    return authOperations.loginAsDemoCustomer();
  }

  public loginAsDemoOwner(): Promise<{ user: AuthUser; business: OwnerBusinessContext }> {
    return authOperations.loginAsDemoOwner();
  }

  public registerCustomer(data: {
    fullName: string;
    phone: string;
    email?: string;
    password: string;
    photoUrl?: string;
  }): Promise<AuthUser> {
    return authOperations.registerCustomer(data);
  }

  public completeCustomerProfile(data: {
    fullName: string;
    phone: string;
    latitude: number;
    longitude: number;
    area: string;
    city: string;
    photoUrl?: string;
  }): Promise<AuthUser> {
    return authOperations.completeCustomerProfile(data);
  }

  public registerOwner(data: {
    fullName: string;
    phone: string;
    email: string;
    password: string;
    shopName?: string;
    shopAddress?: string;
    stallType?: string;
  }): Promise<{ user: AuthUser; shop: OwnerBusinessContext | null }> {
    return authOperations.registerOwner(data);
  }

  public setupOwnerShop(data: {
    ownerName: string;
    shopName: string;
    description: string;
    phone: string;
    address: string;
    area: string;
    city: string;
    state: string;
    pincode: string;
    latitude: number;
    longitude: number;
    openingTime: string;
    closingTime: string;
    upiId: string;
    stallType?: string;
    image?: string;
  }): Promise<{ user: AuthUser; shop: OwnerBusinessContext }> {
    return authOperations.setupOwnerShop(data);
  }

  public updateUserProfile(updates: Partial<AuthUser>): Promise<AuthUser> {
    return authOperations.updateUserProfile(updates);
  }

  public updateAvatar(photoUri: string): Promise<AuthUser> {
    return authOperations.updateAvatar(photoUri);
  }

  public removeAvatar(): Promise<AuthUser> {
    return authOperations.removeAvatar();
  }

  public updateOwnerShop(updates: Partial<OwnerBusinessContext>): Promise<OwnerBusinessContext> {
    return authOperations.updateOwnerShop(updates);
  }

  public resetPassword(
    params: string | { emailOrPhone: string; newPassword?: string }
  ): Promise<{ success: boolean; message: string }> {
    return authOperations.resetPassword(params);
  }
}

export const authService = new AuthService();
