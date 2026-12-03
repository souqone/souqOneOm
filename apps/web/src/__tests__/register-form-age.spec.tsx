import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import RegisterForm from '../app/[locale]/register/register-form';
import { apiRequest } from '../lib/auth';

vi.mock('../lib/auth', () => ({
  apiRequest: vi.fn(),
}));

vi.mock('../providers/auth-provider', () => ({
  useAuth: () => ({ login: vi.fn().mockResolvedValue(undefined) }),
}));

vi.mock('../providers/auth-modal-provider', () => ({
  useAuthModal: () => ({ switchView: vi.fn() }),
}));

vi.mock('../components/google-sign-in', () => ({
  GoogleSignInButton: () => <div data-testid="google-btn" />,
}));

vi.mock('../components/legal/LegalSheet', () => ({
  LegalSheet: () => null,
}));

vi.mock('../components/ui/custom-select', () => ({
  CustomSelect: () => <div data-testid="custom-select" />,
}));

describe('D-B38 Part B: RegisterForm 18+ age confirmation checkbox', () => {
  const mockedApiRequest = vi.mocked(apiRequest);

  beforeEach(() => {
    vi.clearAllMocks();
  });

  function fillRequiredFields() {
    const inputs = screen.getAllByRole('textbox');
    fireEvent.change(inputs[0], { target: { value: 'testuser18' } });
    fireEvent.change(inputs[1], { target: { value: 'user18@example.test' } });
    const passwordInput = document.querySelector('input[type="password"]') as HTMLInputElement;
    fireEvent.change(passwordInput, { target: { value: 'Password123' } });
  }

  it('keeps submit disabled until BOTH terms and 18+ age checkboxes are checked', () => {
    render(<RegisterForm />);
    const checkboxes = screen.getAllByRole('checkbox');
    expect(checkboxes).toHaveLength(2);
    const termsCheckbox = checkboxes[0];
    const ageCheckbox = screen.getByTestId('register-age-checkbox');
    const submitBtn = screen.getByRole('button', { name: /إنشاء حساب مجاني|Create Free Account/i });

    // Neither checked
    expect(submitBtn).toBeDisabled();

    // Only terms checked -> still disabled
    fireEvent.click(termsCheckbox);
    expect(submitBtn).toBeDisabled();

    // Only age checked -> still disabled
    fireEvent.click(termsCheckbox);
    fireEvent.click(ageCheckbox);
    expect(submitBtn).toBeDisabled();

    // Both checked -> enabled
    fireEvent.click(termsCheckbox);
    expect(submitBtn).not.toBeDisabled();
    expect(mockedApiRequest).not.toHaveBeenCalled();
  });

  it('sends acceptTerms:true and ageConfirmed:true in /auth/signup request body', async () => {
    mockedApiRequest.mockResolvedValueOnce({ accessToken: 'tok-1', refreshToken: 'ref-1' });
    render(<RegisterForm />);
    fillRequiredFields();

    const checkboxes = screen.getAllByRole('checkbox');
    fireEvent.click(checkboxes[0]);
    fireEvent.click(screen.getByTestId('register-age-checkbox'));

    const submitBtn = screen.getByRole('button', { name: /إنشاء حساب مجاني|Create Free Account/i });
    fireEvent.click(submitBtn);

    await waitFor(() => {
      expect(mockedApiRequest).toHaveBeenCalledTimes(1);
    });

    const [path, init] = mockedApiRequest.mock.calls[0];
    expect(path).toBe('/auth/signup');
    const parsedBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
    expect(parsedBody.acceptTerms).toBe(true);
    expect(parsedBody.ageConfirmed).toBe(true);
  });

  it('handles 400 AGE_CONFIRMATION_REQUIRED and TERMS_REQUIRED error codes cleanly', async () => {
    mockedApiRequest.mockRejectedValueOnce(
      Object.assign(new Error('raw error'), { status: 400, code: 'AGE_CONFIRMATION_REQUIRED' }),
    );
    render(<RegisterForm />);
    fillRequiredFields();

    const checkboxes = screen.getAllByRole('checkbox');
    fireEvent.click(checkboxes[0]);
    fireEvent.click(screen.getByTestId('register-age-checkbox'));

    const submitBtn = screen.getByRole('button', { name: /إنشاء حساب مجاني|Create Free Account/i });
    fireEvent.click(submitBtn);

    await waitFor(() => {
      expect(
        screen.getByText(/يجب تأكيد أن عمرك 18 سنة أو أكثر|confirm that you are 18/i),
      ).toBeInTheDocument();
    });

    mockedApiRequest.mockRejectedValueOnce(
      Object.assign(new Error('raw terms error'), { status: 400, code: 'TERMS_REQUIRED' }),
    );
    fireEvent.click(submitBtn);

    await waitFor(() => {
      expect(
        screen.getByText(/يجب الموافقة على الشروط والأحكام|agree to the Terms/i),
      ).toBeInTheDocument();
    });
  });
});
