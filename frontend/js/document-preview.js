/* Only inert document formatting reaches the page. Styles are isolated from the app. */
let documentSanitizer;
async function renderDocumentPreview(html, content, navigation, signal) {
    // ES module loaded only for a document: never register an anonymous AMD module with Monaco's loader.
    const {default:DOMPurify} = await (documentSanitizer ||= import('../vendor/purify.es.mjs').catch(error => {
        documentSanitizer = null; throw error;
    }));
    if (signal.aborted) return;
    const fragment = DOMPurify.sanitize(html, {
        ALLOWED_TAGS:['p','br','hr','h1','h2','h3','h4','h5','h6','strong','b','em','i','u','s','del','sup','sub',
            'ul','ol','li','blockquote','pre','code','table','thead','tbody','tfoot','tr','td','th','caption','img','span','div'],
        ALLOWED_ATTR:['src','alt','colspan','rowspan','start'], ALLOW_DATA_ATTR:false, ALLOW_ARIA_ATTR:false,
        RETURN_DOM_FRAGMENT:true
    });
    // No external resources, SVG, styles, handlers, IDs or document links from converted files.
    for (const image of fragment.querySelectorAll('img')) {
        if (!/^data:image\/(?:png|jpeg|gif|webp|bmp|avif);base64,[a-z0-9+/=\s]+$/i.test(image.getAttribute('src') || '')) {
            const placeholder = document.createElement('span'); placeholder.textContent = image.alt || '[Image unavailable]';
            image.replaceWith(placeholder);
        }
    }
    const paper = document.createElement('div'); paper.className = 'ws-preview-paper';
    const root = paper.attachShadow({mode:'open'});
    const style = document.createElement('style');
    style.textContent = `:host{display:block;color:#202735;background:white;font:16px/1.65 system-ui}
        article{box-sizing:border-box;width:800px;min-height:1050px;padding:48px 56px;overflow-wrap:anywhere}
        h1,h2,h3{line-height:1.25;color:#111827}h1{font-size:30px}h2{font-size:24px}
        img{display:block;max-width:100%;height:auto}table{max-width:100%;border-collapse:collapse}
        td,th{border:1px solid #cbd5e1;padding:8px;overflow-wrap:anywhere}pre{white-space:pre-wrap}
        blockquote{border-left:3px solid #94a3b8;padding-left:16px;color:#475569}`;
    const article = document.createElement('article'); article.setAttribute('aria-label','Document content'); article.append(fragment);
    root.append(style,article); content.replaceChildren(paper);
    const resize = () => {
        if (signal.aborted) return;
        navigation.configure({width:800,height:article.offsetHeight}, ({scale}) => { paper.style.zoom = scale; });
    };
    resize();
    for (const image of article.querySelectorAll('img')) image.addEventListener('load', resize, {once:true,signal});
    return paper;
}
