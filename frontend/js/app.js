// Coffee Go - Static Client-Side Web App (INR ₹ Pricing, Browser-Only State)
document.addEventListener('DOMContentLoaded', () => {
    initAuthHeader();
    initDailyZoneMenu();
    initCart();
    initNewsletter();
    initCustomPizzaBuilder();
    initSmoothScroll();
});

const CART_STORAGE_KEY = 'coffeego_cart_v1';
const SUBSCRIBERS_STORAGE_KEY = 'coffeego_subscribers_v1';
const VALID_COUPON_CODE = 'COFFEEGO10';
const COUPON_DISCOUNT_RATE = 0.10;

// State
let cartState = createEmptyCart();
let allMenuItems = [];
let activeCategory = null;
let activeSearchTerm = '';

function createEmptyCart() {
    return {
        items: [],
        subtotal: 0.0,
        discount: 0.0,
        deliveryFee: 0.0,
        total: 0.0,
        discountCode: null,
        totalItemCount: 0
    };
}

function roundMoney(value) {
    return Math.round(value * 100) / 100;
}

function generateId(prefix = 'item') {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
        return crypto.randomUUID();
    }
    return `${prefix}-${Date.now()}-${Math.floor(Math.random() * 100000)}`;
}

function escapeHtmlAttr(value) {
    return String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
}

function safeReadStorage(key, fallback) {
    try {
        const raw = localStorage.getItem(key);
        return raw ? JSON.parse(raw) : fallback;
    } catch (err) {
        return fallback;
    }
}

function safeWriteStorage(key, value) {
    try {
        localStorage.setItem(key, JSON.stringify(value));
    } catch (err) {
        // Ignore storage quota or privacy-mode errors
    }
}

// ---------------- FIREBASE AUTH GUARD FOR ORDERING ----------------
let authRedirectPending = false;

async function ensureAuthenticatedForOrder(actionLabel = 'place an order', triggerBtn = null) {
    if (window.CoffeeGoAuth && typeof window.CoffeeGoAuth.waitForAuthReady === 'function') {
        await window.CoffeeGoAuth.waitForAuthReady();
    }

    const isAuthed = Boolean(
        window.CoffeeGoAuth &&
        typeof window.CoffeeGoAuth.isAuthenticated === 'function' &&
        window.CoffeeGoAuth.isAuthenticated()
    );

    if (isAuthed) return true;

    if (triggerBtn) {
        triggerBtn.disabled = true;
        triggerBtn.setAttribute('aria-disabled', 'true');
        triggerBtn.classList.add('opacity-60', 'cursor-not-allowed');
    }

    if (!authRedirectPending) {
        authRedirectPending = true;
        showToast(`Please log in to ${actionLabel}. Redirecting to login...`, 'error');
        const returnTo = encodeURIComponent(
            `${window.location.pathname || '/'}${window.location.search || ''}${window.location.hash || ''}`
        );
        setTimeout(() => {
            window.location.href = `/login.html?redirect=${returnTo}`;
        }, 550);
    }
    return false;
}

function isUserAuthenticatedSync() {
    return Boolean(
        window.CoffeeGoAuth &&
        typeof window.CoffeeGoAuth.isAuthenticated === 'function' &&
        window.CoffeeGoAuth.isAuthenticated()
    );
}

function syncOrderAuthUI() {
    const authed = isUserAuthenticatedSync();
    const checkoutBtn = document.getElementById('checkout-btn');
    if (checkoutBtn) {
        checkoutBtn.setAttribute('data-auth-required', authed ? 'false' : 'true');
        if (authed) {
            checkoutBtn.disabled = false;
            checkoutBtn.removeAttribute('aria-disabled');
            checkoutBtn.classList.remove('opacity-75', 'bg-stone-600', 'hover:bg-stone-700');
            checkoutBtn.classList.add('bg-[#B33012]', 'hover:bg-[#9E2B10]');
            checkoutBtn.textContent = 'PROCEED TO CHECKOUT';
        } else {
            checkoutBtn.classList.remove('bg-[#B33012]', 'hover:bg-[#9E2B10]');
            checkoutBtn.classList.add('bg-stone-600', 'hover:bg-stone-700', 'opacity-75');
            checkoutBtn.textContent = 'LOG IN TO PLACE ORDER';
        }
    }
}

// Toast notification helper
function showToast(message, type = 'success') {
    const toast = document.getElementById('toast');
    if (!toast) return;

    const icon = type === 'success' ? '✓' : '!';
    const bgColor = type === 'success' ? 'bg-[#181E21]' : 'bg-[#B33012]';

    toast.className = `fixed bottom-6 right-6 ${bgColor} text-white px-5 py-3 rounded-2xl shadow-2xl flex items-center gap-3 z-50 transform translate-y-0 opacity-100 transition-all duration-300`;
    toast.innerHTML = `
        <span class="w-6 h-6 rounded-full bg-white/20 flex items-center justify-center font-bold text-sm">${icon}</span>
        <span class="font-medium text-sm">${escapeHtmlAttr(message)}</span>
    `;

    clearTimeout(window.toastTimer);
    window.toastTimer = setTimeout(() => {
        toast.className = 'fixed bottom-6 right-6 opacity-0 pointer-events-none transform translate-y-8 transition-all duration-300 z-50';
    }, 3500);
}

// ---------------- CART MANAGEMENT (CLIENT-SIDE + LOCALSTORAGE) ----------------
function recalculateCart() {
    if (!Array.isArray(cartState.items)) {
        cartState.items = [];
    }

    let sum = 0.0;
    let count = 0;
    for (const item of cartState.items) {
        const qty = Math.max(0, Number(item.quantity) || 0);
        const unitPrice = Number(item.unitPrice) || 0;
        item.quantity = qty;
        item.unitPrice = unitPrice;
        item.totalPrice = roundMoney(unitPrice * qty);
        sum += item.totalPrice;
        count += qty;
    }

    cartState.subtotal = roundMoney(sum);
    cartState.totalItemCount = count;

    if (cartState.discountCode && cartState.discountCode.trim().toUpperCase() === VALID_COUPON_CODE) {
        cartState.discount = roundMoney(cartState.subtotal * COUPON_DISCOUNT_RATE);
    } else {
        cartState.discount = 0.0;
    }

    const delivery = cartState.items.length === 0 ? 0.0 : (Number(cartState.deliveryFee) || 0.0);
    cartState.total = Math.max(0.0, roundMoney(cartState.subtotal - cartState.discount + delivery));

    safeWriteStorage(CART_STORAGE_KEY, cartState);
    return cartState;
}

function loadCartFromStorage() {
    const saved = safeReadStorage(CART_STORAGE_KEY, null);
    if (saved && Array.isArray(saved.items)) {
        cartState = { ...createEmptyCart(), ...saved };
    } else {
        cartState = createEmptyCart();
    }
    recalculateCart();
    updateCartUI();
}

function initCart() {
    loadCartFromStorage();

    const cartBtn = document.getElementById('header-cart-btn');
    const closeCartBtn = document.getElementById('close-cart-btn');
    const cartOverlay = document.getElementById('cart-overlay');
    const applyCouponBtn = document.getElementById('apply-coupon-btn');
    const checkoutBtn = document.getElementById('checkout-btn');

    if (cartBtn) cartBtn.addEventListener('click', toggleCartDrawer);
    if (closeCartBtn) closeCartBtn.addEventListener('click', toggleCartDrawer);
    if (cartOverlay) cartOverlay.addEventListener('click', toggleCartDrawer);

    if (applyCouponBtn) {
        applyCouponBtn.addEventListener('click', () => {
            const codeInput = document.getElementById('coupon-input');
            const code = codeInput ? codeInput.value.trim() : '';
            if (!code) {
                showToast('Please enter a coupon code', 'error');
                return;
            }
            applyCoupon(code);
        });
    }

    if (checkoutBtn) {
        checkoutBtn.addEventListener('click', openCheckoutModal);
    }

    // Attach Add to Cart to statically rendered buttons (Best sellers & Promos)
    document.querySelectorAll('.add-to-cart-btn').forEach(btn => {
        btn.addEventListener('click', (e) => {
            e.preventDefault();
            const itemId = btn.getAttribute('data-item-id');
            const itemName = btn.getAttribute('data-item-name');
            const size = btn.getAttribute('data-item-size') || 'Regular';
            addToCart(itemId, itemName, size, btn);
        });
    });

    syncOrderAuthUI();
}

function toggleCartDrawer() {
    const drawer = document.getElementById('cart-drawer');
    const overlay = document.getElementById('cart-overlay');
    if (!drawer || !overlay) return;

    const isOpen = !drawer.classList.contains('translate-x-full');
    if (isOpen) {
        drawer.classList.add('translate-x-full');
        overlay.classList.add('hidden');
        document.body.style.overflow = '';
    } else {
        drawer.classList.remove('translate-x-full');
        overlay.classList.remove('hidden');
        document.body.style.overflow = 'hidden';
    }
}

function findMenuItemById(menuItemId) {
    return allMenuItems.find(item => item.id === menuItemId) || null;
}

function resolveItemPrice(item, size) {
    let unitPrice = Number(item.price) || 0;
    if (size && item.sizePrices && typeof item.sizePrices === 'object') {
        const match = Object.entries(item.sizePrices).find(
            ([key]) => key.toLowerCase() === String(size).toLowerCase()
        );
        if (match) {
            unitPrice = Number(match[1]) || unitPrice;
        }
    }
    return unitPrice;
}

async function addToCart(menuItemId, itemName = 'Item', size = 'Regular', triggerBtn = null) {
    const allowed = await ensureAuthenticatedForOrder('add items and order', triggerBtn);
    if (!allowed) return;

    const item = findMenuItemById(menuItemId);
    if (!item) {
        showToast('Item not found in menu', 'error');
        return;
    }

    const finalSize = size || 'Regular';
    const unitPrice = resolveItemPrice(item, finalSize);
    const existing = cartState.items.find(
        ci => ci.menuItemId === menuItemId && String(ci.size || '').toLowerCase() === finalSize.toLowerCase()
    );

    if (existing) {
        existing.quantity += 1;
    } else {
        cartState.items.push({
            id: generateId('ci'),
            menuItemId: item.id,
            name: item.name,
            unitPrice,
            quantity: 1,
            size: finalSize,
            imageUrl: item.imageUrl || '/images/hero_pizza.jpg',
            customizations: [],
            totalPrice: unitPrice
        });
    }

    recalculateCart();
    updateCartUI();
    showToast(`${item.name || itemName} (${finalSize}) added to your order!`);
}

function updateQuantity(cartItemId, qty) {
    if (qty <= 0) {
        removeItem(cartItemId);
        return;
    }
    const target = cartState.items.find(ci => ci.id === cartItemId);
    if (target) {
        target.quantity = qty;
        recalculateCart();
        updateCartUI();
    }
}

function removeItem(cartItemId) {
    cartState.items = cartState.items.filter(ci => ci.id !== cartItemId);
    recalculateCart();
    updateCartUI();
    showToast('Item removed from order');
}

function applyCoupon(code) {
    cartState.discountCode = code.trim();
    recalculateCart();
    updateCartUI();
    if (cartState.discount > 0) {
        showToast(`10% discount applied! You saved ₹${cartState.discount.toFixed(2)}`);
    } else {
        showToast(`Invalid coupon code. Try ${VALID_COUPON_CODE}`, 'error');
    }
}

function clearCart() {
    cartState = createEmptyCart();
    recalculateCart();
    updateCartUI();
}

function updateCartUI() {
    // Header updates with Indian Rupee (₹)
    const badge = document.getElementById('cart-badge');
    const headerPrice = document.getElementById('header-cart-price');
    if (badge) badge.textContent = cartState.totalItemCount || '0';
    if (headerPrice) headerPrice.textContent = `₹ ${(cartState.total || 0).toFixed(2)}`;

    // Drawer list
    const cartItemsList = document.getElementById('cart-items-list');
    const emptyState = document.getElementById('cart-empty-state');
    const cartFooter = document.getElementById('cart-footer-info');

    if (!cartItemsList) return;

    if (!cartState.items || cartState.items.length === 0) {
        cartItemsList.innerHTML = '';
        if (emptyState) emptyState.classList.remove('hidden');
        if (cartFooter) cartFooter.classList.add('hidden');
        return;
    }

    if (emptyState) emptyState.classList.add('hidden');
    if (cartFooter) cartFooter.classList.remove('hidden');

    cartItemsList.innerHTML = cartState.items.map(item => {
        const safeId = escapeHtmlAttr(item.id);
        const safeName = escapeHtmlAttr(item.name);
        const safeSize = escapeHtmlAttr(item.size);
        const safeImg = escapeHtmlAttr(item.imageUrl ? item.imageUrl + '?v=6' : '/images/hero_pizza.jpg');
        const customText = Array.isArray(item.customizations) && item.customizations.length > 0
            ? escapeHtmlAttr(item.customizations.join(' · '))
            : '';

        return `
        <div class="flex items-center gap-4 bg-stone-50 p-3 rounded-2xl border border-stone-200">
            <img src="${safeImg}" alt="${safeName}" class="w-16 h-16 object-cover rounded-xl shadow-sm" />
            <div class="flex-1 min-w-0">
                <h4 class="font-bold text-stone-900 text-sm truncate">${safeName}</h4>
                <p class="text-xs text-stone-500 font-medium">${safeSize} · ₹${Number(item.unitPrice).toFixed(2)}</p>
                ${customText ? `<p class="text-[10px] text-amber-700 truncate mt-0.5">${customText}</p>` : ''}
            </div>
            <div class="flex items-center gap-2">
                <button type="button" data-cart-id="${safeId}" data-next-qty="${item.quantity - 1}" onclick="updateQuantity(this.dataset.cartId, Number(this.dataset.nextQty))" class="w-7 h-7 rounded-full bg-stone-200 hover:bg-stone-300 text-stone-800 flex items-center justify-center font-bold text-sm">-</button>
                <span class="text-sm font-bold w-4 text-center">${item.quantity}</span>
                <button type="button" data-cart-id="${safeId}" data-next-qty="${item.quantity + 1}" onclick="updateQuantity(this.dataset.cartId, Number(this.dataset.nextQty))" class="w-7 h-7 rounded-full bg-[#F5A623] hover:bg-[#E09419] text-stone-950 flex items-center justify-center font-bold text-sm">+</button>
                <button type="button" data-cart-id="${safeId}" onclick="removeItem(this.dataset.cartId)" class="text-stone-400 hover:text-red-500 ml-1 text-xs">✕</button>
            </div>
        </div>
    `;
    }).join('');

    // Summary calculations in INR (₹)
    const subtotalEl = document.getElementById('cart-subtotal');
    const discountEl = document.getElementById('cart-discount');
    const discountRow = document.getElementById('cart-discount-row');
    const totalEl = document.getElementById('cart-total');

    if (subtotalEl) subtotalEl.textContent = `₹ ${cartState.subtotal.toFixed(2)}`;
    if (discountEl) discountEl.textContent = `-₹ ${cartState.discount.toFixed(2)}`;
    if (discountRow) {
        if (cartState.discount > 0) discountRow.classList.remove('hidden');
        else discountRow.classList.add('hidden');
    }
    if (totalEl) totalEl.textContent = `₹ ${cartState.total.toFixed(2)}`;
}

// ---------------- DAILY ZONE MENU & CATEGORY FILTERING ----------------
async function loadMenuItems() {
    if (Array.isArray(window.COFFEEGO_MENU_ITEMS) && window.COFFEEGO_MENU_ITEMS.length > 0) {
        return window.COFFEEGO_MENU_ITEMS;
    }

    const res = await fetch('/data/menu.json');
    if (!res.ok) {
        throw new Error(`HTTP ${res.status} loading /data/menu.json`);
    }
    const data = await res.json();
    if (!Array.isArray(data)) {
        throw new Error('Unexpected menu JSON payload');
    }
    return data;
}

async function initDailyZoneMenu() {
    const catButtons = document.querySelectorAll('.category-card');
    const searchInput = document.getElementById('menu-search-input');

    // Bind category button filters immediately so UI stays responsive
    catButtons.forEach(btn => {
        btn.addEventListener('click', () => {
            catButtons.forEach(b => {
                b.classList.remove('bg-[#7F2417]', 'text-white', 'shadow-lg');
                b.classList.add('bg-white/80', 'text-stone-800');
            });
            btn.classList.remove('bg-white/80', 'text-stone-800');
            btn.classList.add('bg-[#7F2417]', 'text-white', 'shadow-lg');

            activeCategory = (btn.getAttribute('data-category') || 'ALL').trim().toUpperCase();
            activeSearchTerm = searchInput ? searchInput.value.trim().toLowerCase() : '';
            renderDailyZoneItems(activeSearchTerm);
        });
    });

    // Search filter input
    if (searchInput) {
        searchInput.addEventListener('input', (e) => {
            activeSearchTerm = e.target.value.trim().toLowerCase();
            renderDailyZoneItems(activeSearchTerm);
        });
    }

    // Load synchronously from menu-data.js (zero backend required)
    if (Array.isArray(window.COFFEEGO_MENU_ITEMS) && window.COFFEEGO_MENU_ITEMS.length > 0) {
        allMenuItems = window.COFFEEGO_MENU_ITEMS;
        renderDailyZoneItems(activeSearchTerm);
        return;
    }

    try {
        allMenuItems = await loadMenuItems();
    } catch (err) {
        console.error('Failed to load static menu items:', err);
        allMenuItems = [];
        showToast('Unable to load menu items right now.', 'error');
    }

    renderDailyZoneItems(activeSearchTerm);
}

function renderDailyZoneItems(searchTerm = activeSearchTerm) {
    const container = document.getElementById('daily-zone-items-grid');
    if (!container) return;

    const normalizedCategory = activeCategory ? activeCategory.trim().toUpperCase() : '';
    const normalizedSearch = (searchTerm || '').trim().toLowerCase();

    // Do not display any items by default until the user selects a category (or actively searches)
    if (!normalizedCategory && !normalizedSearch) {
        container.innerHTML = `
            <div class="col-span-full py-10 text-center text-stone-500">
                <p class="font-display text-xl uppercase tracking-wide text-[#7F2417] mb-1">Select a Category</p>
                <p class="text-xs font-medium">Click any category button above to view menu items.</p>
            </div>
        `;
        return;
    }

    let filtered = Array.isArray(allMenuItems) ? allMenuItems : [];
    if (normalizedCategory && normalizedCategory !== 'ALL') {
        filtered = filtered.filter(item =>
            (item.category || '').trim().toUpperCase() === normalizedCategory
        );
    }

    if (normalizedSearch) {
        filtered = filtered.filter(item =>
            (item.name || '').toLowerCase().includes(normalizedSearch) ||
            (item.description || '').toLowerCase().includes(normalizedSearch) ||
            (item.category || '').toLowerCase().includes(normalizedSearch)
        );
    }

    if (filtered.length === 0) {
        container.innerHTML = `
            <div class="col-span-full py-12 text-center text-stone-500">
                <p class="font-display text-xl uppercase mb-1">No items found</p>
                <p class="text-xs">Try selecting a different category or search term.</p>
            </div>
        `;
        return;
    }

    container.innerHTML = filtered.map(item => {
        const safeId = escapeHtmlAttr(item.id);
        const safeName = escapeHtmlAttr(item.name);
        const safeCategory = escapeHtmlAttr(item.category);
        const safeDescription = escapeHtmlAttr(item.description);
        const safeBadge = escapeHtmlAttr(item.badge);
        const safeImg = escapeHtmlAttr(item.imageUrl ? item.imageUrl + '?v=6' : '/images/hero_pizza.jpg');
        const hasSizes = item.sizePrices && Object.keys(item.sizePrices).length > 0;
        const sizeOptionsHtml = hasSizes ? `
            <div class="mt-2 mb-3 flex items-center justify-center gap-1.5 flex-wrap">
                ${Object.entries(item.sizePrices).map(([sName, sPrice], idx) => {
                    const safeSizeName = escapeHtmlAttr(sName);
                    return `
                    <button type="button" onclick="selectItemSize(this.dataset.itemId, this.dataset.size, Number(this.dataset.price), this)" class="size-pill-btn px-2.5 py-0.5 rounded-full text-[10px] font-bold border ${idx === 0 ? 'bg-stone-900 text-white border-stone-900 active-size' : 'bg-stone-100 text-stone-700 border-stone-200'} transition hover:bg-stone-800 hover:text-white" data-item-id="${safeId}" data-size="${safeSizeName}" data-price="${sPrice}">
                        ${safeSizeName}: ₹${sPrice}
                    </button>
                `;
                }).join('')}
            </div>
        ` : '';

        return `
            <div class="bg-white rounded-3xl p-5 border border-stone-200/80 shadow-md hover:shadow-xl transition-all duration-300 flex flex-col justify-between group transform hover:-translate-y-1" id="card-${safeId}">
                <div>
                    <div class="relative overflow-hidden rounded-2xl mb-4 h-40 bg-stone-100">
                        <img src="${safeImg}" alt="${safeName}" class="w-full h-full object-cover group-hover:scale-105 transition duration-500" />
                        <span class="absolute top-2.5 left-2.5 bg-black/60 backdrop-blur-xs text-white text-[10px] font-black uppercase px-2.5 py-0.5 rounded-full tracking-wider">
                            ${safeCategory}
                        </span>
                        ${item.badge ? `
                            <span class="absolute top-2.5 right-2.5 bg-[#B33012] text-white text-[10px] font-black uppercase px-2 py-0.5 rounded-md tracking-wider shadow">
                                ${safeBadge}
                            </span>
                        ` : ''}
                    </div>
                    <h4 class="font-display text-lg text-stone-900 uppercase tracking-wide leading-tight mb-1 truncate" title="${safeName}">
                        ${safeName}
                    </h4>
                    <p class="text-xs text-stone-500 font-medium leading-relaxed line-clamp-2 mb-2">
                        ${safeDescription}
                    </p>
                </div>

                <div>
                    ${sizeOptionsHtml}
                    <div class="pt-2 border-t border-stone-100 flex items-center justify-between mt-1">
                        <div>
                            <span class="text-[10px] text-stone-400 font-bold block uppercase">Price</span>
                            <span class="font-display text-base text-[#B33012] price-label" id="price-label-${safeId}">
                                ${escapeHtmlAttr(item.priceDisplay || '₹' + item.price)}
                            </span>
                        </div>
                        <button type="button" data-item-id="${safeId}" data-item-name="${safeName}" onclick="handleCardAddToCart(this.dataset.itemId, this.dataset.itemName, this)" class="bg-[#F5A623] hover:bg-[#E09419] text-stone-950 font-bold text-xs uppercase px-4 py-2 rounded-full shadow-sm hover:shadow transition transform hover:scale-105 flex items-center gap-1.5">
                            <svg class="w-3.5 h-3.5 text-stone-900" fill="none" stroke="currentColor" stroke-width="2.5" viewBox="0 0 24 24">
                                <path stroke-linecap="round" stroke-linejoin="round" d="M3 3h2l.4 2M7 13h10l4-8H5.4M7 13L5.4 5M7 13l-2.293 2.293c-.63.63-.184 1.707.707 1.707H17m0 0a2 2 0 100 4 2 2 0 000-4zm-8 2a2 2 0 11-4 0 2 2 0 014 0z"/>
                            </svg>
                            ADD
                        </button>
                    </div>
                </div>
            </div>
        `;
    }).join('');
}

function selectItemSize(itemId, sizeName, sizePrice, btn) {
    const card = document.getElementById(`card-${itemId}`);
    if (!card) return;

    card.querySelectorAll('.size-pill-btn').forEach(b => {
        b.classList.remove('bg-stone-900', 'text-white', 'border-stone-900', 'active-size');
        b.classList.add('bg-stone-100', 'text-stone-700', 'border-stone-200');
    });

    btn.classList.remove('bg-stone-100', 'text-stone-700', 'border-stone-200');
    btn.classList.add('bg-stone-900', 'text-white', 'border-stone-900', 'active-size');

    const priceLabel = document.getElementById(`price-label-${itemId}`);
    if (priceLabel) {
        priceLabel.textContent = `₹${sizePrice}`;
    }
}

function handleCardAddToCart(itemId, itemName, triggerBtn = null) {
    const card = document.getElementById(`card-${itemId}`);
    let selectedSize = 'Regular';
    if (card) {
        const activePill = card.querySelector('.size-pill-btn.active-size');
        if (activePill) {
            selectedSize = activePill.getAttribute('data-size');
        }
    }
    addToCart(itemId, itemName, selectedSize, triggerBtn);
}

// ---------------- CHECKOUT MODAL (CLIENT-SIDE ORDER CONFIRMATION) ----------------
async function openCheckoutModal() {
    const checkoutBtn = document.getElementById('checkout-btn');
    const allowed = await ensureAuthenticatedForOrder('place an order', checkoutBtn);
    if (!allowed) return;

    if (!cartState.items || cartState.items.length === 0) {
        showToast('Your cart is empty!', 'error');
        return;
    }
    const modal = document.getElementById('checkout-modal');
    if (modal) {
        modal.classList.remove('hidden');
        const checkoutTotal = document.getElementById('checkout-modal-total');
        if (checkoutTotal) checkoutTotal.textContent = `₹ ${cartState.total.toFixed(2)}`;
        const session = window.CoffeeGoAuth ? window.CoffeeGoAuth.getSession() : null;
        const form = document.getElementById('checkout-form');
        if (session && form) {
            if (form.customerName && !form.customerName.value && session.fullName) {
                form.customerName.value = session.fullName;
            }
            if (form.phone && !form.phone.value && session.phoneDigits) {
                form.phone.value = session.phoneDigits;
            }
        }
    }
}

function closeCheckoutModal() {
    const modal = document.getElementById('checkout-modal');
    if (modal) modal.classList.add('hidden');
}

let isSubmittingOrder = false;

async function ensureEmailVerifiedForOrder() {
    if (!window.CoffeeGoAuth) return false;
    if (typeof window.CoffeeGoAuth.reloadCurrentUser === 'function') {
        await window.CoffeeGoAuth.reloadCurrentUser();
    }
    const verified = typeof window.CoffeeGoAuth.isEmailVerified === 'function'
        ? window.CoffeeGoAuth.isEmailVerified()
        : Boolean(window.CoffeeGoAuth.getCurrentUser?.()?.emailVerified);

    if (!verified) {
        showToast('Please verify your email address before placing an order. Check your inbox for the verification link.', 'error');
        return false;
    }
    return true;
}

async function submitOrder(e) {
    e.preventDefault();
    if (isSubmittingOrder) return;

    const form = document.getElementById('checkout-form');
    if (!form) return;

    const submitBtn = form.querySelector('button[type="submit"]');
    const originalLabel = submitBtn ? submitBtn.textContent.trim() || 'CONFIRM ORDER' : 'CONFIRM ORDER';

    const resetSubmitBtn = () => {
        if (submitBtn) {
            submitBtn.disabled = false;
            submitBtn.removeAttribute('aria-disabled');
            submitBtn.classList.remove('opacity-60', 'cursor-not-allowed');
            submitBtn.textContent = originalLabel;
        }
    };

    const allowed = await ensureAuthenticatedForOrder('place an order', submitBtn);
    if (!allowed) return;

    const emailVerified = await ensureEmailVerifiedForOrder();
    if (!emailVerified) return;

    const data = {
        customerName: form.customerName.value.trim(),
        phone: form.phone.value.trim(),
        address: form.address.value.trim(),
        paymentMethod: form.paymentMethod.value,
        notes: form.notes ? form.notes.value.trim() : ''
    };

    if (!data.customerName || !data.phone || !data.address) {
        showToast('Please fill in all delivery details', 'error');
        return;
    }

    if (!cartState.items || cartState.items.length === 0) {
        showToast('Your cart is empty!', 'error');
        return;
    }

    if (!window.CoffeeGoOrders || typeof window.CoffeeGoOrders.saveOrder !== 'function') {
        showToast('Order service is still loading. Please try again in a moment.', 'error');
        return;
    }

    isSubmittingOrder = true;
    if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.textContent = 'PLACING ORDER...';
    }

    try {
        const session = window.CoffeeGoAuth ? window.CoffeeGoAuth.getSession() : null;
        const fbUser = window.CoffeeGoAuth && typeof window.CoffeeGoAuth.getCurrentUser === 'function'
            ? window.CoffeeGoAuth.getCurrentUser()
            : null;
        const rawEmail = session?.email || (fbUser?.email && !fbUser.email.endsWith('@phone.coffeego.app') ? fbUser.email : '');
        const orderId = 'CFG-' + (10000 + Math.floor(Math.random() * 90000));
        const orderPayload = {
            orderId,
            status: 'CONFIRMED',
            userId: fbUser?.uid || session?.uid || '',
            customerName: data.customerName,
            email: rawEmail,
            phone: data.phone || fbUser?.phoneNumber || session?.phone || '',
            address: data.address,
            paymentMethod: data.paymentMethod,
            notes: data.notes,
            items: cartState.items.map(item => ({
                menuItemId: item.menuItemId || '',
                name: item.name || 'Item',
                size: item.size || 'Regular',
                quantity: Number(item.quantity) || 1,
                unitPrice: Number(item.unitPrice) || 0,
                totalPrice: Number(item.totalPrice) || (Number(item.unitPrice) || 0) * (Number(item.quantity) || 1),
                imageUrl: item.imageUrl || '',
                customizations: Array.isArray(item.customizations) ? item.customizations : []
            })),
            subtotal: cartState.subtotal,
            discount: cartState.discount,
            discountCode: cartState.discountCode || '',
            deliveryFee: cartState.deliveryFee || 0,
            total: cartState.total,
            estimatedDeliveryMinutes: 30
        };

        const saved = await window.CoffeeGoOrders.saveOrder(orderPayload);

        if (!saved || !saved.ok) {
            showToast(saved?.error || 'Could not save order to Firestore. Please try again.', 'error');
            return;
        }

        const result = {
            success: true,
            orderId,
            docId: saved.docId,
            status: 'CONFIRMED',
            total: orderPayload.total,
            estimatedDeliveryMinutes: 30,
            message: `Order #${orderId} placed successfully! Our courier is speeding to ${data.address} within our 30-minute guarantee!`
        };

        closeCheckoutModal();
        toggleCartDrawer();
        clearCart();
        form.reset();
        openOrderSuccessModal(result);
        showToast(`Order #${orderId} placed successfully!`);
    } catch (err) {
        console.error('[CoffeeGo] Order submission failed:', err);
        showToast(err?.message || 'Unexpected error placing order. Please try again.', 'error');
    } finally {
        isSubmittingOrder = false;
        resetSubmitBtn();
    }
}

function openOrderSuccessModal(orderData) {
    const modal = document.getElementById('order-success-modal');
    if (!modal) return;

    const idEl = document.getElementById('success-order-id');
    const totalEl = document.getElementById('success-order-total');
    const timeEl = document.getElementById('success-order-time');
    if (idEl) idEl.textContent = orderData.orderId;
    if (totalEl) totalEl.textContent = `₹ ${Number(orderData.total || 0).toFixed(2)}`;
    if (timeEl) timeEl.textContent = `${orderData.estimatedDeliveryMinutes || 30} Minutes`;

    modal.classList.remove('hidden');
}

function closeOrderSuccessModal() {
    const modal = document.getElementById('order-success-modal');
    if (!modal) return;
    modal.classList.add('hidden');
}

// ---------------- NEWSLETTER SUBSCRIPTION (CLIENT-SIDE) ----------------
function initNewsletter() {
    const form = document.getElementById('subscribe-form');
    if (form) {
        form.addEventListener('submit', (e) => {
            e.preventDefault();
            const input = document.getElementById('subscribe-email');
            const email = input ? input.value.trim().toLowerCase() : '';

            if (!email || !email.includes('@')) {
                showToast('Please enter a valid email address', 'error');
                return;
            }

            const subscribers = safeReadStorage(SUBSCRIBERS_STORAGE_KEY, []);
            const list = Array.isArray(subscribers) ? subscribers : [];
            if (list.includes(email)) {
                showToast(`You are already subscribed! Use your discount code ${VALID_COUPON_CODE} for 10% off.`);
            } else {
                list.push(email);
                safeWriteStorage(SUBSCRIBERS_STORAGE_KEY, list);
                showToast(`Welcome to Coffee Go! Your 10% discount coupon code is ${VALID_COUPON_CODE}.`);
            }

            input.value = '';
            const couponInput = document.getElementById('coupon-input');
            if (couponInput) couponInput.value = VALID_COUPON_CODE;
        });
    }

    const footerForm = document.getElementById('footer-subscribe-form');
    if (footerForm) {
        footerForm.addEventListener('submit', (e) => {
            e.preventDefault();
            const input = document.getElementById('footer-subscribe-email');
            const email = input ? input.value.trim() : '';
            if (email && email.includes('@')) {
                showToast(`Thanks for subscribing! Use coupon ${VALID_COUPON_CODE} for 10% off.`);
                input.value = '';
            } else {
                showToast('Please enter a valid email', 'error');
            }
        });
    }
}

// ---------------- CUSTOM PIZZA BUILDER IN INR (₹) ----------------
function calculateCustomPizzaPrice(crust, base, toppingsCount) {
    let total = 80.00; // Base crust in INR (₹)
    if (crust === 'Stuffed Crust' || crust === 'Deep Dish Pan') total += 30.00;
    if (crust === 'Gluten Free') total += 40.00;

    if (base === 'Basil Pesto') total += 25.00;
    if (base === 'Creamy Garlic Parmesan' || base === 'Smoky BBQ') total += 20.00;

    total += toppingsCount * 25.00;
    return roundMoney(total);
}

function initCustomPizzaBuilder() {
    const triggerBtn = document.getElementById('open-pizza-builder-btn');
    const modal = document.getElementById('custom-pizza-modal');
    const closeBtn = document.getElementById('close-pizza-modal-btn');
    const form = document.getElementById('custom-pizza-form');

    if (triggerBtn) {
        triggerBtn.addEventListener('click', () => {
            if (modal) modal.classList.remove('hidden');
            recalculateCustomPizzaPrice();
        });
    }

    if (closeBtn && modal) {
        closeBtn.addEventListener('click', () => modal.classList.add('hidden'));
    }

    if (form) {
        form.addEventListener('change', recalculateCustomPizzaPrice);
        form.addEventListener('submit', async (e) => {
            e.preventDefault();
            const submitBtn = form.querySelector('button[type="submit"]');
            const allowed = await ensureAuthenticatedForOrder('order a custom pizza', submitBtn);
            if (!allowed) return;

            const crust = form.crust.value;
            const base = form.base.value;
            const selectedIngredients = Array.from(form.querySelectorAll('input[name="ingredients"]:checked')).map(cb => cb.value);

            if (selectedIngredients.length === 0) {
                showToast('Please select at least one topping', 'error');
                return;
            }

            const size = form.size ? form.size.value : 'Medium';
            const finalPrice = calculateCustomPizzaPrice(crust, base, selectedIngredients.length);
            const details = [
                `Crust: ${crust}`,
                `Base: ${base}`,
                `Toppings: ${selectedIngredients.join(', ')}`
            ];

            cartState.items.push({
                id: generateId('cp'),
                menuItemId: 'custom-pizza',
                name: `Custom Pizza (${crust})`,
                unitPrice: finalPrice,
                quantity: 1,
                size,
                imageUrl: '/images/promo_custom_pizza.jpg',
                customizations: details,
                totalPrice: finalPrice
            });

            recalculateCart();
            updateCartUI();
            if (modal) modal.classList.add('hidden');
            toggleCartDrawer();
            showToast('Custom Pizza added to your order!');
        });
    }
}

function recalculateCustomPizzaPrice() {
    const form = document.getElementById('custom-pizza-form');
    if (!form) return;

    const crust = form.crust ? form.crust.value : 'Thin Crust';
    const base = form.base ? form.base.value : 'Classic Tomato';
    const toppings = form.querySelectorAll('input[name="ingredients"]:checked').length;
    const total = calculateCustomPizzaPrice(crust, base, toppings);

    const priceEl = document.getElementById('custom-pizza-live-price');
    if (priceEl) priceEl.textContent = `₹ ${total.toFixed(2)}`;
}

// ---------------- HEADER ACCOUNT & SESSION ----------------
function initAuthHeader() {
    const userBtn = document.getElementById('nav-user-btn');
    const userDot = document.getElementById('nav-user-dot');
    const userMenu = document.getElementById('nav-user-menu');
    const userName = document.getElementById('nav-user-name');
    const userId = document.getElementById('nav-user-id');
    const unverifiedBox = document.getElementById('nav-unverified-box');
    const resendVerifyBtn = document.getElementById('nav-resend-verify-btn');
    const adminLink = document.getElementById('nav-admin-orders-link');
    const logoutBtn = document.getElementById('nav-logout-btn');
    if (!userBtn) return;

    const getSession = () => (window.CoffeeGoAuth ? window.CoffeeGoAuth.getSession() : null);
    const checkIsAdmin = () => Boolean(
        window.CoffeeGoAuth &&
        typeof window.CoffeeGoAuth.isAdmin === 'function' &&
        window.CoffeeGoAuth.isAdmin()
    );

    const refreshHeader = () => {
        const session = getSession();
        const isAdminUser = checkIsAdmin();
        if (adminLink) {
            adminLink.classList.toggle('hidden', !isAdminUser);
        }
        if (session) {
            if (userDot) userDot.classList.remove('hidden');
            userBtn.title = `Signed in as ${session.fullName || session.identifier}`;
            if (userName) userName.textContent = session.fullName || 'Coffee Go Member';
            if (userId) userId.textContent = session.identifier || '';
            if (unverifiedBox) {
                unverifiedBox.classList.toggle('hidden', !(session.email && !session.emailVerified));
            }
        } else {
            if (userDot) userDot.classList.add('hidden');
            if (unverifiedBox) unverifiedBox.classList.add('hidden');
            userBtn.title = 'Sign In / Create Account';
            if (userMenu) userMenu.classList.add('hidden');
        }
    };

    if (resendVerifyBtn) {
        resendVerifyBtn.addEventListener('click', async () => {
            if (!window.CoffeeGoAuth || typeof window.CoffeeGoAuth.resendVerificationEmail !== 'function') return;
            resendVerifyBtn.disabled = true;
            const res = await window.CoffeeGoAuth.resendVerificationEmail();
            resendVerifyBtn.disabled = false;
            if (res.ok) {
                showToast('Verification email sent! Check your inbox.');
            } else {
                showToast(res.error || 'Could not resend verification email.', 'error');
            }
        });
    }

    userBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const session = getSession();
        if (!session) {
            window.location.href = '/login.html';
            return;
        }
        if (userMenu) userMenu.classList.toggle('hidden');
    });

    if (logoutBtn) {
        logoutBtn.addEventListener('click', async () => {
            if (window.CoffeeGoAuth) await window.CoffeeGoAuth.logout();
            refreshHeader();
    syncOrderAuthUI();
            showToast('You have been signed out.');
        });
    }

    window.addEventListener('coffeego:auth-changed', () => {
        refreshHeader();
        syncOrderAuthUI();
    });

    document.addEventListener('click', (e) => {
        if (userMenu && !userMenu.classList.contains('hidden')) {
            const wrapper = document.getElementById('nav-user-wrapper');
            if (wrapper && !wrapper.contains(e.target)) {
                userMenu.classList.add('hidden');
            }
        }
    });

    refreshHeader();
    syncOrderAuthUI();
}

function initSmoothScroll() {
    document.querySelectorAll('a[href^="#"]').forEach(anchor => {
        anchor.addEventListener('click', function (e) {
            const targetId = this.getAttribute('href');
            if (targetId === '#' || !targetId) return;
            const targetEl = document.querySelector(targetId);
            if (targetEl) {
                e.preventDefault();
                targetEl.scrollIntoView({ behavior: 'smooth' });
            }
        });
    });
}
