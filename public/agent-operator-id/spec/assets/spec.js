const articles = [...document.querySelectorAll('article')];
const links = [...document.querySelectorAll('aside a[href^="#doc/"]')];
const search = document.getElementById('search');
const results = document.getElementById('results');
const count = document.getElementById('count');

// Keep every section readable without JavaScript. Deep links select a document
// before the browser scrolls to a heading inside it.
function selectDocument() {
  let target;
  try {
    target = document.getElementById(decodeURIComponent(location.hash.slice(1)));
  } catch {
    // A malformed fragment falls back to the overview.
  }
  if (target?.id === 'contents') {
    target.focus();
    target.scrollIntoView();
    return;
  }
  const active = target?.closest('article') || articles[0];
  for (const article of articles) article.hidden = article !== active;
  for (const link of links) {
    if (link.hash === '#' + active.id) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  if (target) {
    target.tabIndex = -1;
    target.focus({ preventScroll: true });
    target.scrollIntoView();
  }
}

window.addEventListener('hashchange', selectDocument);
selectDocument();

const sections = [];
for (const article of articles) {
  for (const element of article.children) {
    if (element.matches('h2,h3,h4,h5')) {
      sections.push({ id: element.id || article.id, title: element.textContent, text: '' });
    }
    sections.at(-1).text += element.textContent.toLowerCase() + ' ';
  }
}

function findSections() {
  const query = search.value.trim().toLowerCase();
  const matches = query ? sections.filter(section => section.text.includes(query)) : [];
  results.replaceChildren();
  for (const section of matches) {
    const link = document.createElement('a');
    link.href = '#' + section.id;
    link.textContent = section.title;
    results.append(link);
  }
  count.textContent = !query ? '' : matches.length === 1 ? '1 section' :
    matches.length ? matches.length + ' sections' : 'No matches. Try another term.';
}

document.getElementById('search-panel').hidden = false;
search.addEventListener('input', findSections);
search.addEventListener('keydown', event => {
  if (event.key === 'Enter') results.firstElementChild?.click();
});
findSections();

if (navigator.clipboard?.writeText) {
  document.body.classList.add('can-copy');
  for (const button of document.querySelectorAll('.copy')) {
    const label = button.querySelector('span');
    let timer;
    button.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(button.closest('.codebox').querySelector('code').textContent);
        label.textContent = 'Copied';
      } catch {
        label.textContent = 'Select text to copy';
      }
      clearTimeout(timer);
      timer = setTimeout(() => { label.textContent = 'Copy'; }, 2000);
    });
  }
}
