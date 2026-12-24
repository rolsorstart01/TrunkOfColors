import { db, auth, escapeHtml, safeImageUrl } from "./firebase-init.js";
import {
    collection, addDoc, onSnapshot, doc, deleteDoc, updateDoc, getDoc,
    writeBatch, deleteField, serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.8.0/firebase-firestore.js";
import {
    signInWithEmailAndPassword, onAuthStateChanged, signOut
} from "https://www.gstatic.com/firebasejs/10.8.0/firebase-auth.js";

// Admin access is decided by Firebase Auth and enforced by firestore.rules
// (custom claim `admin: true`, or a uid in the rules' admin list).
// Nothing on this page grants access by itself.

const gate = document.getElementById('admin-gate');
const content = document.getElementById('admin-content');
const gateStatus = document.getElementById('admin-gate-status');
let unsubscribers = [];
let purchasesByArtwork = {};

// --- 1. Sign in / out ---
document.getElementById('admin-login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const email = document.getElementById('admin-email').value.trim();
    const password = document.getElementById('admin-pass').value;
    gateStatus.innerText = "Signing in...";
    try {
        await signInWithEmailAndPassword(auth, email, password);
        document.getElementById('admin-pass').value = "";
    } catch (error) {
        console.error("Sign-in error:", error.code);
        gateStatus.innerText = "Sign-in failed. Check your email and password.";
    }
});

document.getElementById('admin-logout').addEventListener('click', () => signOut(auth));

onAuthStateChanged(auth, async (user) => {
    unsubscribers.forEach((stop) => stop());
    unsubscribers = [];

    if (!user || user.isAnonymous) {
        gate.style.display = "block";
        content.style.display = "none";
        return;
    }

    const token = await user.getIdTokenResult();
    if (token.claims.admin !== true) {
        // The rules may still allow this account through the uid list;
        // if they don't, every read and write below will be refused.
        console.warn("Signed-in account has no admin claim.");
    }

    gateStatus.innerText = "";
    gate.style.display = "none";
    content.style.display = "block";
    loadInventory();
});

// --- 2. Add New Artwork ---
document.getElementById('add-art-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const submitBtn = document.getElementById('submit-btn');
    const statusLabel = document.getElementById('upload-status');

    const title = document.getElementById('art-title').value.trim();
    const imageUrl = safeImageUrl(document.getElementById('art-image-url').value.trim());
    const buyPrice = parseInt(document.getElementById('art-buy-price').value, 10);
    const startBid = parseInt(document.getElementById('art-start-bid').value, 10);
    const duration = parseInt(document.getElementById('auction-duration').value, 10);

    if (!title || title.length > 120) {
        statusLabel.innerText = "Title is required (max 120 characters).";
        return;
    }
    if (!imageUrl) {
        statusLabel.innerText = "Image link must start with https://";
        return;
    }
    if (!Number.isInteger(startBid) || startBid < 0) {
        statusLabel.innerText = "Starting bid must be a whole number.";
        return;
    }
    if (!Number.isInteger(duration) || duration < 1 || duration > 24 * 30) {
        statusLabel.innerText = "Duration must be between 1 and 720 hours.";
        return;
    }

    try {
        submitBtn.disabled = true;
        statusLabel.innerText = "Saving...";

        // Calculate end time (Now + hours converted to ms)
        const endTime = Date.now() + (duration * 60 * 60 * 1000);

        await addDoc(collection(db, "artworks"), {
            title: title,
            image: imageUrl,
            buyPrice: Number.isInteger(buyPrice) && buyPrice > 0 ? buyPrice : null,
            currentBid: startBid,
            endTime: endTime,
            status: "active",
            topBidder: "No bids yet",
            topBidderUid: null,
            timestamp: serverTimestamp()
        });

        statusLabel.innerText = "Listing Live!";
        e.target.reset();
    } catch (error) {
        console.error("Firebase Error:", error.code, error.message);
        statusLabel.innerText = "Upload Failed";
        alert("Permission denied. Make sure you are signed in with an admin account.");
    } finally {
        submitBtn.disabled = false;
    }
});

// --- 3. Load Inventory (Real-Time) ---
function topBidDocId(item) {
    if (item.topBidderUid === "legacy") return "legacy";
    if (!item.topBidderUid) return null;
    return `${item.topBidderUid}_${item.currentBid}`;
}

// Older listings kept the bidder's phone number and an access field on the
// public document. Move the phone number to the private bids sub-collection
// and remove both fields from the public document.
async function cleanLegacyFields(id, item) {
    if (!("adminKey" in item) && !("bidderPhone" in item)) return;
    const batch = writeBatch(db);
    const artRef = doc(db, "artworks", id);
    const update = { adminKey: deleteField(), bidderPhone: deleteField() };
    if (item.bidderPhone && item.bidderPhone !== "N/A") {
        batch.set(doc(db, "artworks", id, "bids", "legacy"), {
            uid: "legacy",
            name: String(item.topBidder || ""),
            phone: String(item.bidderPhone),
            amount: item.currentBid,
            createdAt: serverTimestamp()
        });
        update.topBidderUid = "legacy";
    }
    batch.update(artRef, update);
    try {
        await batch.commit();
    } catch (error) {
        console.error("Legacy cleanup failed:", error.code);
    }
}

async function fillBidderDetails(id, item, cell) {
    const bidId = topBidDocId(item);
    let phone = "N/A";
    if (bidId) {
        try {
            const bidSnap = await getDoc(doc(db, "artworks", id, "bids", bidId));
            if (bidSnap.exists()) phone = bidSnap.data().phone || "N/A";
        } catch (error) {
            console.error("Bid lookup failed:", error.code);
        }
    }
    const purchase = purchasesByArtwork[id];
    cell.innerHTML = `
        <div class="bidder-details">
            <strong>User:</strong> ${escapeHtml(item.topBidder)}<br>
            <strong>Phone:</strong> ${escapeHtml(phone)}
            ${purchase ? `<br><strong>Payment reported:</strong> ${escapeHtml(purchase.paymentId)} (verify in Razorpay before marking sold)` : ""}
        </div>`;
}

function loadInventory() {
    const stopPurchases = onSnapshot(collection(db, "purchases"), (snapshot) => {
        purchasesByArtwork = {};
        snapshot.forEach((p) => {
            const data = p.data();
            if (data.artworkId) purchasesByArtwork[data.artworkId] = data;
        });
    }, (error) => console.error("Purchases listener:", error.code));

    const stopArtworks = onSnapshot(collection(db, "artworks"), (snapshot) => {
        const list = document.getElementById('inventory-list');
        list.innerHTML = '';

        snapshot.forEach((docSnap) => {
            const item = docSnap.data();
            const id = docSnap.id;
            const status = String(item.status || "");
            cleanLegacyFields(id, item);

            const row = document.createElement('tr');
            row.innerHTML = `
                <td><strong>${escapeHtml(item.title)}</strong></td>
                <td><span class="status-${escapeHtml(status)}">${escapeHtml(status.toUpperCase())}</span></td>
                <td>₹${escapeHtml(item.currentBid)}</td>
                <td class="bidder-cell"></td>
                <td>
                    <div class="action-btns">
                        ${status === 'active' ? `<button class="sold-btn" data-action="sold" data-id="${escapeHtml(id)}">Mark Sold</button>` : ''}
                        <button class="delete-btn" data-action="delete" data-id="${escapeHtml(id)}">Delete</button>
                    </div>
                </td>
            `;
            list.appendChild(row);
            fillBidderDetails(id, item, row.querySelector('.bidder-cell'));
        });
    }, (error) => {
        console.error("Inventory listener:", error.code);
        alert("Could not load inventory. This account may not have admin access.");
    });

    unsubscribers.push(stopPurchases, stopArtworks);
}

document.getElementById('inventory-list').addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-action]');
    if (!btn) return;
    const id = btn.getAttribute('data-id');
    if (btn.dataset.action === 'sold') markSold(id);
    if (btn.dataset.action === 'delete') deleteArt(id);
});

// --- 4. Mark Item as Sold ---
async function markSold(id) {
    if (!confirm("Mark this artwork as SOLD? This stops all bidding.")) return;

    try {
        await updateDoc(doc(db, "artworks", id), { status: "sold" });
        alert("Status updated to SOLD.");
    } catch (error) {
        console.error("Sold Update Error:", error.code);
        alert("Permission denied. Make sure you are signed in with an admin account.");
    }
}

// --- 5. Delete Artwork ---
async function deleteArt(id) {
    if (!confirm("Permanently delete this artwork?")) return;

    try {
        await deleteDoc(doc(db, "artworks", id));
        alert("Item deleted successfully.");
    } catch (error) {
        console.error("Delete Error:", error.code);
        alert("Delete failed. Make sure you are signed in with an admin account.");
    }
}

// --- 6. Export to CSV (Excel) ---
function csvCell(value) {
    let text = String(value ?? "").replace(/\s+/g, " ").trim();
    // Stop spreadsheet apps from treating the cell as a formula.
    if (/^[=+\-@]/.test(text)) text = "'" + text;
    return `"${text.replace(/"/g, '""')}"`;
}

document.getElementById('export-btn').addEventListener('click', () => {
    const rows = document.querySelectorAll("#inventory-list tr");
    if (rows.length === 0) {
        alert("No data to export.");
        return;
    }

    let csvContent = "Title,Status,Price,Bidder,Phone\n";

    rows.forEach(row => {
        const title = row.cells[0].innerText;
        const status = row.cells[1].innerText;
        const price = row.cells[2].innerText.replace("₹", "");

        const bidderLines = row.cells[3].innerText.split('\n');
        const bidderName = (bidderLines[0] || "").replace("User:", "").trim();
        const bidderPhone = (bidderLines[1] || "N/A").replace("Phone:", "").trim();

        csvContent += [title, status, price, bidderName, bidderPhone].map(csvCell).join(",") + "\n";
    });

    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.setAttribute("href", url);
    link.setAttribute("download", `TOC_Inventory_${new Date().toLocaleDateString()}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
});
