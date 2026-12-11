import { pencilCorners, pencilSetupActive, type PencilCommand, type PencilCorner, type PencilSetupStatus } from '@thierryc/plotter-core';

const cornerLabels: Record<PencilCorner, string> = {
  'top-left': 'Top left', 'top-right': 'Top right', 'bottom-left': 'Bottom left', 'bottom-right': 'Bottom right',
};
const phaseLabels = {
  positioning: 'Moving with pencil raised', hovering: 'Tracing the hover rectangle',
  spiral: 'Tracing the spiral', stopping: 'Stopping and lifting', stopped: 'Stopped', failed: 'Setup interrupted',
};

export class PencilSetupPanel {
  private readonly events = new window.AbortController();
  private readonly corners: HTMLButtonElement[];
  private readonly startButton: HTMLButtonElement;
  private readonly stopButton: HTMLButtonElement;
  private readonly height: HTMLElement;
  private readonly feedback: HTMLElement;
  private corner: PencilCorner = 'top-left';
  private id?: string;
  private status: PencilSetupStatus | null = null;
  private ready = false;
  private down = false;
  private raises = 0;
  private sequence = 0;
  private received = 0;
  private sending = 0;
  private starting = false;
  private stopping = false;
  private interval?: ReturnType<typeof setInterval>;

  constructor(root: HTMLElement,
              private request: (command: PencilCommand) => Promise<PencilSetupStatus | null>) {
    root.innerHTML = `
      <div class="pencil-corners" role="group" aria-label="Paper corners">
        ${pencilCorners.map(corner => `<button type="button" data-corner="${corner}">${cornerLabels[corner]}</button>`).join('')}
      </div>
      <p><kbd>↓</kbd> Hold to lower · <kbd>↑</kbd> Tap to raise · <kbd>Space</kbd> Stop</p>
      <p><strong>Pen height</strong> <span data-pencil-height>Unknown</span></p>
      <p data-pencil-feedback role="status"></p>
      <div class="pencil-actions">
        <button type="button" data-pencil-start>Start</button>
        <button type="button" data-pencil-stop>Stop</button>
      </div>`;
    const { signal } = this.events;
    this.corners = [...root.querySelectorAll<HTMLButtonElement>('[data-corner]')];
    this.startButton = root.querySelector('[data-pencil-start]')!;
    this.stopButton = root.querySelector('[data-pencil-stop]')!;
    this.height = root.querySelector('[data-pencil-height]')!;
    this.feedback = root.querySelector('[data-pencil-feedback]')!;
    this.corners.forEach(button => button.addEventListener('click', () => {
      const corner = button.dataset.corner as PencilCorner;
      if (this.corner === corner) return;
      this.corner = corner;
      this.down = false;
      this.render();
      this.sendInput();
    }, { signal }));
    this.startButton.addEventListener('click', () => void this.start(), { signal });
    this.stopButton.addEventListener('click', () => this.stop(), { signal });
    root.addEventListener('keydown', this.key, { signal });
    root.addEventListener('keyup', this.key, { signal });
    root.addEventListener('focusout', event => {
      if (!root.contains(event.relatedTarget as Node | null)) this.stop();
    }, { signal });
    window.addEventListener('blur', () => this.stop(), { signal });
    window.addEventListener('pagehide', () => this.stop(), { signal });
    document.addEventListener('visibilitychange', () => { if (document.hidden) this.stop(); }, { signal });
    this.render();
  }

  setReady(ready: boolean) {
    this.ready = ready;
    this.render();
  }

  private render() {
    for (const button of this.corners) {
      button.setAttribute('aria-pressed', String(button.dataset.corner === this.corner));
      button.disabled = this.stopping;
    }
    this.startButton.disabled = !this.ready || !!this.id;
    this.stopButton.disabled = !this.id || this.stopping;
    const height = this.status?.height;
    this.height.textContent = height == null ? 'Unknown' : `${Number(height.toFixed(2))}%`;
  }

  private key = (event: KeyboardEvent) => {
    if (!this.id || !['ArrowDown', 'ArrowUp', ' ', 'Escape'].includes(event.key)) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.type === 'keydown' && (event.key === ' ' || event.key === 'Escape')) {
      this.stop();
    } else if (!this.stopping && !event.repeat && event.key === 'ArrowDown') {
      this.down = event.type === 'keydown';
      this.sendInput();
    } else if (!this.stopping && !event.repeat && event.key === 'ArrowUp' && event.type === 'keydown') {
      this.raises++;
      this.sendInput();
    }
  };

  private async start() {
    if (!this.ready || this.id) return;
    // MCP Apps may run in a sandboxed iframe without a secure-context randomUUID.
    const id = Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('');
    this.id = id;
    this.starting = true;
    this.status = null;
    this.down = false;
    this.raises = this.sequence = this.received = 0;
    this.feedback.textContent = 'Starting…';
    this.stopButton.disabled = false;
    this.stopButton.focus();
    this.render();
    try {
      const status = await this.request({ action: 'start', id, corner: this.corner });
      if (this.stopping || this.id !== id) {
        await this.request({ action: 'stop', id });
        return;
      }
      this.consume(id, status);
      if (this.id === id) {
        this.interval = setInterval(() => { if (!this.sending) this.sendInput(); }, 220);
      }
    } catch (error) {
      if (this.id === id) this.fail(error);
    } finally {
      this.starting = false;
    }
  }

  private sendInput() {
    const id = this.id;
    if (!id || this.stopping || this.starting) return;
    const sequence = ++this.sequence;
    this.sending++;
    void this.request({ action: 'input', id, sequence, corner: this.corner, down: this.down, raises: this.raises })
      .then(status => {
        if (this.id !== id || this.stopping || sequence <= this.received) return;
        this.received = sequence;
        this.consume(id, status);
      }, error => { if (this.id === id && !this.stopping && sequence > this.received) this.fail(error); })
      .finally(() => { this.sending--; });
  }

  private consume(id: string, status: PencilSetupStatus | null) {
    if (this.id !== id) return;
    this.status = status;
    this.feedback.textContent = status?.error ?? (status ? phaseLabels[status.phase] : 'Pencil Setup is no longer connected.');
    if (!pencilSetupActive(status)) this.clear();
    this.render();
  }

  stop() {
    const id = this.id;
    if (!id || this.stopping) return;
    this.stopping = true;
    this.down = false;
    clearInterval(this.interval);
    this.feedback.textContent = phaseLabels.stopping;
    // Keep the focused Stop button enabled until motion settles. Disabling the
    // focused button would send keyboard focus back to the host.
    void this.request({ action: 'stop', id }).then(async status => {
      while (this.id === id && pencilSetupActive(status) && !this.events.signal.aborted) {
        await new Promise(resolve => setTimeout(resolve, 180));
        status = await this.request({ action: 'status', id });
      }
      this.consume(id, status);
    }, error => { if (this.id === id) this.fail(error); }).catch(error => {
      if (this.id === id) this.fail(error);
    });
  }

  private clear() {
    clearInterval(this.interval);
    this.id = undefined;
    this.stopping = false;
  }

  private fail(error: unknown) {
    const id = this.id;
    this.clear();
    if (id) void this.request({ action: 'stop', id }).catch(() => {});
    this.status = null;
    this.feedback.textContent = error instanceof Error ? error.message : String(error);
    this.render();
  }

  destroy() {
    this.stop();
    this.events.abort();
  }
}
