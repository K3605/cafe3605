// Coffee Go - Firebase Firestore Orders Module
import {
    addDoc,
    collection,
    doc,
    getDocs,
    onSnapshot,
    orderBy,
    query,
    serverTimestamp,
    updateDoc
} from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-firestore.js';
import { db } from './firebase-config.js?v=2';

export const ORDERS_COLLECTION = 'orders';
export const ORDER_STATUSES = [
    'CONFIRMED',
    'PREPARING',
    'OUT_FOR_DELIVERY',
    'DELIVERED',
    'CANCELLED'
];
const FIRESTORE_TIMEOUT_MS = 12000;

function withTimeout(promise, ms = FIRESTORE_TIMEOUT_MS, timeoutMessage = 'Request timed out.') {
    let timerId;
    const timeoutPromise = new Promise((_, reject) => {
        timerId = setTimeout(() => {
            const err = new Error(timeoutMessage);
            err.code = 'deadline-exceeded';
            reject(err);
        }, ms);
    });
    return Promise.race([promise, timeoutPromise]).finally(() => clearTimeout(timerId));
}

function formatFirestoreError(err) {
    const code = err?.code || '';
    const msg = String(err?.message || '');
    switch (code) {
        case 'deadline-exceeded':
            return 'Order timed out reaching Firestore. Make sure Cloud Firestore Database is enabled in Firebase Console and check your connection.';
        case 'permission-denied':
            if (msg.toLowerCase().includes('service')) {
                return 'Cloud Firestore API is disabled or blocked on project coffeego-bebb4. Enable Firestore Database in Firebase Console → Build → Firestore Database.';
            }
            return 'Firestore permission denied. Check your Firestore Security Rules in Firebase Console (allow authenticated users to create orders).';
        case 'not-found':
        case 'failed-precondition':
            return 'Firestore database is not created yet. Open Firebase Console → Build → Firestore Database and click "Create database".';
        case 'unavailable':
            return 'Firestore is temporarily unreachable. Check your internet connection and try again.';
        case 'unauthenticated':
            return 'Please sign in with Firebase Authentication first.';
        default:
            return msg || 'Unable to communicate with Firestore.';
    }
}

function normalizeOrderDoc(docSnap) {
    const data = docSnap.data() || {};
    let createdAtMs = 0;
    if (data.createdAt && typeof data.createdAt.toMillis === 'function') {
        createdAtMs = data.createdAt.toMillis();
    } else if (data.createdAtIso) {
        const parsed = Date.parse(data.createdAtIso);
        createdAtMs = Number.isNaN(parsed) ? 0 : parsed;
    }

    return {
        docId: docSnap.id,
        orderId: data.orderId || docSnap.id.slice(0, 8).toUpperCase(),
        status: data.status || 'CONFIRMED',
        userId: data.userId || '',
        customerName: data.customerName || 'Guest',
        email: data.email || '',
        phone: data.phone || '',
        address: data.address || '',
        paymentMethod: data.paymentMethod || 'COD',
        notes: data.notes || '',
        items: Array.isArray(data.items) ? data.items : [],
        subtotal: Number(data.subtotal) || 0,
        discount: Number(data.discount) || 0,
        discountCode: data.discountCode || '',
        deliveryFee: Number(data.deliveryFee) || 0,
        total: Number(data.total) || 0,
        estimatedDeliveryMinutes: Number(data.estimatedDeliveryMinutes) || 30,
        createdAtMs,
        createdAtIso: data.createdAtIso || (createdAtMs ? new Date(createdAtMs).toISOString() : '')
    };
}

async function saveOrder(orderData) {
    try {
        const payload = {
            orderId: orderData.orderId,
            status: orderData.status || 'CONFIRMED',
            userId: orderData.userId || '',
            customerName: orderData.customerName || '',
            email: orderData.email || '',
            phone: orderData.phone || '',
            address: orderData.address || '',
            paymentMethod: orderData.paymentMethod || 'COD',
            notes: orderData.notes || '',
            items: Array.isArray(orderData.items)
                ? orderData.items.map((item) => ({
                    menuItemId: item.menuItemId || '',
                    name: item.name || 'Item',
                    size: item.size || 'Regular',
                    quantity: Number(item.quantity) || 1,
                    unitPrice: Number(item.unitPrice) || 0,
                    totalPrice: Number(item.totalPrice) || (Number(item.unitPrice) || 0) * (Number(item.quantity) || 1),
                    imageUrl: item.imageUrl || '',
                    customizations: Array.isArray(item.customizations) ? item.customizations : []
                }))
                : [],
            subtotal: Number(orderData.subtotal) || 0,
            discount: Number(orderData.discount) || 0,
            discountCode: orderData.discountCode || '',
            deliveryFee: Number(orderData.deliveryFee) || 0,
            total: Number(orderData.total) || 0,
            estimatedDeliveryMinutes: Number(orderData.estimatedDeliveryMinutes) || 30,
        createdAt: serverTimestamp(),
        createdAtIso: new Date().toISOString()
        };

        const ref = await withTimeout(
            addDoc(collection(db, ORDERS_COLLECTION), payload),
            FIRESTORE_TIMEOUT_MS,
            'Firestore write timed out.'
        );
        return { ok: true, docId: ref.id, orderId: payload.orderId };
    } catch (err) {
        console.error('[CoffeeGoOrders] saveOrder failed:', err);
        return {
            ok: false,
            code: err?.code || 'FIRESTORE_ERROR',
            error: formatFirestoreError(err)
        };
    }
}

async function fetchOrders() {
    try {
        const snapshot = await withTimeout(
            getDocs(collection(db, ORDERS_COLLECTION)),
            FIRESTORE_TIMEOUT_MS,
            'Firestore read timed out.'
        );
        const orders = snapshot.docs.map(normalizeOrderDoc);
        orders.sort((a, b) => b.createdAtMs - a.createdAtMs);
        return { ok: true, orders };
    } catch (err) {
        console.error('[CoffeeGoOrders] fetchOrders failed:', err);
        return {
            ok: false,
            code: err?.code || 'FIRESTORE_ERROR',
            error: formatFirestoreError(err)
        };
    }
}

function subscribeOrders(onUpdate, onError) {
    // Listen to the entire orders collection and sort client-side by createdAtMs (desc)
    // so new orders with pending serverTimestamp() and older docs missing createdAt
    // both appear immediately in real time without needing an index or page refresh.
    const colRef = collection(db, ORDERS_COLLECTION);
    return onSnapshot(
        colRef,
        (snapshot) => {
            const orders = snapshot.docs.map(normalizeOrderDoc);
            orders.sort((a, b) => b.createdAtMs - a.createdAtMs);
            const newDocIds = snapshot
                .docChanges()
                .filter((change) => change.type === 'added')
                .map((change) => change.doc.id);
            onUpdate(orders, { newDocIds, fromCache: snapshot.metadata.fromCache });
        },
        (err) => {
            if (onError) {
                onError(formatFirestoreError(err), err);
            }
        }
    );
}

async function updateOrderStatus(docId, status) {
    try {
        const ref = doc(db, ORDERS_COLLECTION, docId);
        await withTimeout(
            updateDoc(ref, {
                status,
                updatedAt: serverTimestamp()
            }),
            FIRESTORE_TIMEOUT_MS,
            'Status update timed out.'
        );
        return { ok: true };
    } catch (err) {
        console.error('[CoffeeGoOrders] updateOrderStatus failed:', err);
        return {
            ok: false,
            code: err?.code || 'FIRESTORE_ERROR',
            error: formatFirestoreError(err)
        };
    }
}

export const CoffeeGoOrders = {
    ORDERS_COLLECTION,
    ORDER_STATUSES,
    saveOrder,
    fetchOrders,
    subscribeOrders,
    updateOrderStatus,
    formatFirestoreError
};

window.CoffeeGoOrders = CoffeeGoOrders;
