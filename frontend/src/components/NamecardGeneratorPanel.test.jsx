import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import NamecardGeneratorPanel from './NamecardGeneratorPanel';

const { mockGetDocument, mockBuildNamecardPdf } = vi.hoisted(() => ({
  mockGetDocument: vi.fn(),
  mockBuildNamecardPdf: vi.fn(),
}));

vi.mock('pdfjs-dist', () => ({
  GlobalWorkerOptions: {},
  getDocument: mockGetDocument,
}));

vi.mock('./namecardPdf', () => ({
  buildNamecardPdf: mockBuildNamecardPdf,
}));

vi.mock('../hooks/useI18n', () => ({
  useI18n: () => ({ t: key => key }),
}));

const participants = [
  { id: 'one', first_name: 'Alexandra', last_name: 'Example-Surname', registration_status: 'confirmed' },
  { id: 'two', first_name: 'Robin', last_name: 'Attendee', registration_status: 'paid' },
  { id: 'cancelled', first_name: 'Removed', last_name: 'Person', registration_status: 'cancelled' },
];

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  delete document.fonts;
  mockGetDocument.mockReset();
  mockBuildNamecardPdf.mockReset();
});

function configureFontPreview() {
  vi.stubGlobal('FontFace', class {
    constructor(family) {
      this.family = family;
    }

    load() {
      return Promise.resolve(this);
    }
  });
  Object.defineProperty(document, 'fonts', {
    configurable: true,
    value: { add: vi.fn(), delete: vi.fn() },
  });
}

function makePdfFile(name) {
  const file = new File(['%PDF'], name, { type: 'application/pdf' });
  Object.defineProperty(file, 'arrayBuffer', {
    value: vi.fn().mockResolvedValue(new ArrayBuffer(4)),
  });
  return file;
}

describe('NamecardGeneratorPanel', () => {
  it('shows names only on the front and alternates front/back pages', () => {
    render(<NamecardGeneratorPanel participantList={participants} />);

    expect(screen.getByText('Alexandra')).toBeInTheDocument();
    expect(screen.getByText('Example-Surname')).toBeInTheDocument();
    expect(screen.getByText('namecards.page_count')).toBeInTheDocument();
    expect(screen.queryByText('Removed Person')).not.toBeInTheDocument();
    expect(screen.getAllByText('namecards.no_name_on_back')).toHaveLength(1);

    fireEvent.click(screen.getByRole('button', { name: 'namecards.back' }));
    const back = screen.getByRole('img', { name: 'DIN A4 namecards.preview namecards.back' });
    expect(within(back).queryByText('Alexandra')).not.toBeInTheDocument();
    expect(within(back).queryByText('Example-Surname')).not.toBeInTheDocument();
  });

  it('shows up to four participants on each A4 front page', () => {
    const fiveParticipants = Array.from({ length: 5 }, (_, index) => ({
      id: `participant-${index + 1}`,
      first_name: `First${index + 1}`,
      last_name: `Last${index + 1}`,
      registration_status: 'confirmed',
    }));
    render(<NamecardGeneratorPanel participantList={fiveParticipants} />);
    const firstSheet = screen.getByRole('img', { name: 'DIN A4 namecards.preview namecards.front' });
    expect(firstSheet).toHaveClass('aspect-[210/297]');
    expect(within(firstSheet).getByText('DIN A4 · 210 × 297 mm')).toBeInTheDocument();
    expect(within(firstSheet).getByText('First1')).toBeInTheDocument();
    expect(within(firstSheet).getByText('First4')).toBeInTheDocument();
    expect(within(firstSheet).queryByText('First5')).not.toBeInTheDocument();

    fireEvent.change(screen.getAllByRole('combobox').at(-1), {
      target: { value: 'participant-5' },
    });
    const secondSheet = screen.getByRole('img', { name: 'DIN A4 namecards.preview namecards.front' });
    expect(within(secondSheet).getByText('First5')).toBeInTheDocument();
    expect(within(secondSheet).queryByText('First1')).not.toBeInTheDocument();
  });

  it('renders the uploaded PDF template and changes alignment', async () => {
    configureFontPreview();
    const page = {
      getViewport: () => ({ width: 1190, height: 1684 }),
      render: () => ({ promise: Promise.resolve(), cancel: vi.fn() }),
    };
    mockGetDocument.mockReturnValue({
      promise: Promise.resolve({
        getPage: vi.fn().mockResolvedValue(page),
      }),
      destroy: vi.fn().mockResolvedValue(),
    });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({});

    render(<NamecardGeneratorPanel participantList={participants} />);
    const [frontInput, backInput, fontInput] = document.querySelectorAll('input[type="file"]');
    const frontFile = makePdfFile('front.pdf');
    const fontFile = makePdfFile('custom.ttf');

    fireEvent.change(frontInput, {
      target: { files: [frontFile] },
    });
    fireEvent.change(backInput, {
      target: { files: [makePdfFile('back.pdf')] },
    });
    expect(screen.getByRole('button', { name: 'namecards.export' })).toBeDisabled();
    fireEvent.change(fontInput, { target: { files: [fontFile] } });
    expect(screen.getAllByText('front.pdf')).toHaveLength(2);
    expect(screen.getByText('back.pdf')).toBeInTheDocument();
    expect(screen.getByText('custom.ttf')).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'namecards.export' })).toBeEnabled();
    });
    await waitFor(() => expect(mockGetDocument).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(document.querySelector('canvas')).toHaveAttribute('width', '1190'));
    await waitFor(() => {
      expect(screen.getByText('Alexandra').parentElement).toHaveStyle({
        fontFamily: 'MoimioNamecardFont',
      });
    });

    const horizontal = screen.getByLabelText('namecards.horizontal');
    fireEvent.change(horizontal, { target: { value: '18' } });
    expect(horizontal).toHaveValue('18');
  });

  it('generates and downloads a print PDF when templates and a font are selected', async () => {
    configureFontPreview();
    const page = {
      getViewport: () => ({ width: 1190, height: 1684 }),
      render: () => ({ promise: Promise.resolve(), cancel: vi.fn() }),
    };
    mockGetDocument.mockReturnValue({
      promise: Promise.resolve({ getPage: vi.fn().mockResolvedValue(page) }),
      destroy: vi.fn().mockResolvedValue(),
    });
    mockBuildNamecardPdf.mockResolvedValue(new Uint8Array([37, 80, 68, 70]));
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({});
    vi.stubGlobal('URL', {
      createObjectURL: vi.fn().mockReturnValue('blob:namecards'),
      revokeObjectURL: vi.fn(),
    });
    const clickLink = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    render(<NamecardGeneratorPanel participantList={participants} />);
    const [frontInput, backInput, fontInput] = document.querySelectorAll('input[type="file"]');
    fireEvent.change(frontInput, { target: { files: [makePdfFile('front.pdf')] } });
    fireEvent.change(backInput, { target: { files: [makePdfFile('back.pdf')] } });
    fireEvent.change(fontInput, { target: { files: [makePdfFile('custom.ttf')] } });

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'namecards.export' })).toBeEnabled();
    });
    fireEvent.click(screen.getByRole('button', { name: 'namecards.export' }));

    await waitFor(() => expect(mockBuildNamecardPdf).toHaveBeenCalledWith({
      frontFile: expect.objectContaining({ name: 'front.pdf' }),
      backFile: expect.objectContaining({ name: 'back.pdf' }),
      fontFile: expect.objectContaining({ name: 'custom.ttf' }),
      participants: participants.slice(0, 2),
      adjustments: {},
    }));
    await waitFor(() => {
      expect(screen.getByText('namecards.export_success')).toHaveAttribute('role', 'status');
    });
    expect(clickLink).toHaveBeenCalledOnce();
  });
});
