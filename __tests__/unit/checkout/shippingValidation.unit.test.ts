// __tests__/unit/checkout/shippingValidation.unit.test.ts
  // Unit tests for checkout form validation rules (mirrors CheckoutPage.validateInfo logic)

  interface FormData {
    firstName: string;
    lastName:  string;
    email:     string;
    phone:     string;
    street:    string;
    city:      string;
    notes?:    string;
  }

  // Extracted from CheckoutPage.validateInfo — kept in sync manually.
  // If you change CheckoutPage validation rules, update this mirror.
  function validateShippingForm(form: FormData): Partial<Record<keyof FormData, string>> {
    const errors: Partial<Record<keyof FormData, string>> = {};
    if (!form.firstName.trim() || form.firstName.length < 2)
      errors.firstName = 'At least 2 characters';
    if (!form.lastName.trim() || form.lastName.length < 2)
      errors.lastName = 'At least 2 characters';
    if (!form.email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email))
      errors.email = 'Valid email required';
    if (!form.phone || form.phone.replace(/\D/g, '').length < 11)
      errors.phone = 'Valid Egyptian phone required';
    if (!form.street || form.street.length < 5)
      errors.street = 'Full street address required';
    return errors;
  }

  const VALID_FORM: FormData = {
    firstName: 'Ahmed',
    lastName:  'Hassan',
    email:     'ahmed@example.com',
    phone:     '01012345678',
    street:    '123 El-Tahrir St',
    city:      'Cairo',
  };

  describe('Shipping form validation — happy path', () => {
    it('passes a fully valid form', () => {
      expect(validateShippingForm(VALID_FORM)).toEqual({});
    });
  });

  describe('Shipping form validation — firstName', () => {
    it('rejects an empty firstName', () => {
      const e = validateShippingForm({ ...VALID_FORM, firstName: '' });
      expect(e.firstName).toBeTruthy();
    });

    it('rejects a single-char firstName', () => {
      const e = validateShippingForm({ ...VALID_FORM, firstName: 'A' });
      expect(e.firstName).toBeTruthy();
    });

    it('accepts a 2-char firstName', () => {
      const e = validateShippingForm({ ...VALID_FORM, firstName: 'Mo' });
      expect(e.firstName).toBeUndefined();
    });

    it('rejects whitespace-only firstName', () => {
      const e = validateShippingForm({ ...VALID_FORM, firstName: '  ' });
      expect(e.firstName).toBeTruthy();
    });
  });

  describe('Shipping form validation — lastName', () => {
    it('rejects an empty lastName', () => {
      expect(validateShippingForm({ ...VALID_FORM, lastName: '' }).lastName).toBeTruthy();
    });

    it('accepts a 2-char lastName', () => {
      expect(validateShippingForm({ ...VALID_FORM, lastName: 'Li' }).lastName).toBeUndefined();
    });
  });

  describe('Shipping form validation — email', () => {
    it('rejects missing @', () => {
      expect(validateShippingForm({ ...VALID_FORM, email: 'invalidemail' }).email).toBeTruthy();
    });

    it('rejects missing domain', () => {
      expect(validateShippingForm({ ...VALID_FORM, email: 'user@' }).email).toBeTruthy();
    });

    it('rejects missing TLD', () => {
      expect(validateShippingForm({ ...VALID_FORM, email: 'user@domain' }).email).toBeTruthy();
    });

    it('accepts a standard email', () => {
      expect(validateShippingForm({ ...VALID_FORM, email: 'user@domain.com' }).email).toBeUndefined();
    });

    it('accepts a subdomain email', () => {
      expect(validateShippingForm({ ...VALID_FORM, email: 'user@mail.domain.com' }).email).toBeUndefined();
    });
  });

  describe('Shipping form validation — phone', () => {
    it('rejects a phone with fewer than 11 digits', () => {
      expect(validateShippingForm({ ...VALID_FORM, phone: '0101234' }).phone).toBeTruthy();
    });

    it('accepts an 11-digit phone', () => {
      expect(validateShippingForm({ ...VALID_FORM, phone: '01012345678' }).phone).toBeUndefined();
    });

    it('accepts phone with formatting characters (dashes/spaces)', () => {
      // Strip non-digits: 010-1234-5678 → 11 digits
      expect(validateShippingForm({ ...VALID_FORM, phone: '010-1234-5678' }).phone).toBeUndefined();
    });

    it('rejects empty phone', () => {
      expect(validateShippingForm({ ...VALID_FORM, phone: '' }).phone).toBeTruthy();
    });
  });

  describe('Shipping form validation — street', () => {
    it('rejects a street with fewer than 5 chars', () => {
      expect(validateShippingForm({ ...VALID_FORM, street: 'Main' }).street).toBeTruthy();
    });

    it('accepts a 5-char street', () => {
      expect(validateShippingForm({ ...VALID_FORM, street: 'Cairo' }).street).toBeUndefined();
    });

    it('rejects empty street', () => {
      expect(validateShippingForm({ ...VALID_FORM, street: '' }).street).toBeTruthy();
    });
  });

  describe('Shipping form validation — multiple errors', () => {
    it('reports all errors simultaneously', () => {
      const errors = validateShippingForm({
        firstName: '', lastName: '', email: 'bad', phone: '123', street: 'ab', city: '',
      });
      expect(Object.keys(errors).length).toBeGreaterThanOrEqual(4);
      expect(errors.firstName).toBeTruthy();
      expect(errors.lastName).toBeTruthy();
      expect(errors.email).toBeTruthy();
      expect(errors.phone).toBeTruthy();
      expect(errors.street).toBeTruthy();
    });
  });
  