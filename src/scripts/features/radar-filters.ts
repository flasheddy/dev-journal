export function initRadarFilters(): void {
  const filterBar = document.querySelector<HTMLElement>('[data-radar-filter]');
  const list = document.querySelector<HTMLElement>('[data-radar-list]');
  if (!filterBar || !list) return;

  const scopeButtons = Array.from(
    filterBar.querySelectorAll<HTMLButtonElement>('[data-radar-scope]'),
  );
  const topicButtons = Array.from(
    filterBar.querySelectorAll<HTMLButtonElement>('[data-radar-topic]'),
  );
  const cards = Array.from(list.querySelectorAll<HTMLElement>('[data-radar-event]'));
  const countEl = document.querySelector<HTMLElement>('[data-radar-count]');
  const emptyEl = list.querySelector<HTMLElement>('[data-radar-empty]');
  if (scopeButtons.length === 0 || topicButtons.length === 0) return;

  const initialScope =
    scopeButtons.find((button) => button.classList.contains('is-active'))?.dataset.radarScope ??
    'online-hybrid';
  const initialTopic =
    topicButtons.find((button) => button.classList.contains('is-active'))?.dataset.radarTopic ??
    'all';

  let scope = initialScope;
  let topic = initialTopic;

  const setPressed = (buttons: HTMLButtonElement[], active: string, attribute: string): void => {
    for (const button of buttons) {
      const isSelected = button.dataset[attribute] === active;
      button.classList.toggle('is-active', isSelected);
      button.setAttribute('aria-pressed', String(isSelected));
    }
  };

  const apply = (): void => {
    setPressed(scopeButtons, scope, 'radarScope');
    setPressed(topicButtons, topic, 'radarTopic');

    let visibleCount = 0;
    for (const card of cards) {
      const isOnline = card.dataset.online === 'true';
      const isHybrid = card.dataset.format === 'hybrid';
      const topics = (card.dataset.topics ?? '').split(',').filter(Boolean);
      const scopeMatches = scope === 'all' || isOnline || isHybrid;
      const topicMatches = topic === 'all' || topics.includes(topic);
      const visible = scopeMatches && topicMatches;
      card.hidden = !visible;
      if (visible) visibleCount += 1;
    }

    if (countEl) {
      countEl.textContent = `${visibleCount} ${visibleCount === 1 ? 'event' : 'events'}`;
    }
    if (emptyEl) {
      emptyEl.hidden = visibleCount > 0;
    }
  };

  if (filterBar.dataset.radarBound !== 'true') {
    filterBar.dataset.radarBound = 'true';
    filterBar.addEventListener('click', (event) => {
      if (!(event.target instanceof Element)) return;

      const scopeButton = event.target.closest<HTMLButtonElement>('[data-radar-scope]');
      if (scopeButton) {
        scope = scopeButton.dataset.radarScope ?? 'online-hybrid';
        apply();
        return;
      }

      const topicButton = event.target.closest<HTMLButtonElement>('[data-radar-topic]');
      if (topicButton) {
        topic = topicButton.dataset.radarTopic ?? 'all';
        apply();
      }
    });
  }

  apply();
}
