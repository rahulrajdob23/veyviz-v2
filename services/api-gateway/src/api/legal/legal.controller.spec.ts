import { LegalController } from './legal.controller';

describe('LegalController', () => {
  it('exposes public current legal documents without user acceptance status', async () => {
    const documents = [
      {
        documentType: 'terms_and_conditions',
        version: '2026-05-03',
        locale: 'en',
        title: 'Veyviz End User Terms and Conditions',
        content: 'Terms',
        documentHash: 'hash-terms',
        effectiveDate: '2026-05-03T00:00:00.000Z',
        requiredForProductAccess: true,
      },
    ];
    const legalService = {
      getCurrentRequiredDocuments: jest
        .fn()
        .mockResolvedValue({ data: documents }),
      getUserAcceptanceStatus: jest.fn(),
    };
    const controller = new LegalController(legalService as any);

    await expect(controller.publicCurrent('en')).resolves.toEqual({
      documents,
    });

    expect(legalService.getCurrentRequiredDocuments).toHaveBeenCalledWith('en');
    expect(legalService.getUserAcceptanceStatus).not.toHaveBeenCalled();
  });
});
