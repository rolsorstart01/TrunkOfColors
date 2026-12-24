import { db, auth, escapeHtml, safeImageUrl } from "./firebase-init.js";
import {
    collection, query, where, onSnapshot, doc, getDoc, writeBatch, addDoc, serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.8.0/firebase-firestore.js";
import { signInAnonymously, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-auth.js";

// Razorpay publishable key id (safe to be public). Replace with the live key id.
const RAZORPAY_KEY_ID = "rzp_test_YOUR_ACTUAL_KEY";

const artGrid = document.getElementById('art-grid');

// Tracker to manage intervals
const activeTimers = {};

// Bidders get a lightweight anonymous Firebase session so firestore.rules
// can tie each bid to a signed-in user.
let authReady = new Promise((resolve) => {
    const stop = onAuthStateChanged(auth, (user) => {
        if (user) { stop(); resolve(user); }
    });
});

async function ensureSignedIn() {
    if (auth.currentUser) return auth.currentUser;
    await signInAnonymously(auth);
    return authReady;
}

// 2. Timer Logic
function runTimer(id, endTime) {
    if (activeTimers[id]) clearInterval(activeTimers[id]);

    const tick = async () => {
        const timerDisplay = document.getElementById(`timer-${id}`);
        const now = Date.now();
        const distance = endTime - now;

        if (distance <= 0) {
            clearInterval(activeTimers[id]);
            const card = timerDisplay?.closest('.art-card');
            if (card) card.remove();
            return;
        }

        const hours = Math.floor((distance % (1000 * 60 * 60 * 24)) / (1000 * 60 * 60));
        const minutes = Math.floor((distance % (1000 * 60 * 60)) / (1000 * 60));
        const seconds = Math.floor((distance % (1000 * 60)) / 1000);

        if (timerDisplay) {
            timerDisplay.textContent = `${hours}h ${minutes}m ${seconds}s left`;
        }
    };

    tick();
    activeTimers[id] = setInterval(tick, 1000);
}

// 3. Start Application & Real-time Listener
function startApp() {
    const q = query(
        collection(db, "artworks"),
        where("status", "==", "active")
    );

    onSnapshot(q, (snapshot) => {
        artGrid.innerHTML = '';

        if (snapshot.empty) {
            artGrid.innerHTML = '<p class="courier-prime-regular">No active auctions right now.</p>';
            return;
        }

        const now = Date.now();
        snapshot.forEach((docSnap) => {
            const data = docSnap.data();
            if (data.endTime > now) {
                renderCard(docSnap.id, data);
            }
        });
    });
}

// 4. Render Artwork Cards
function renderCard(id, item) {
    const card = document.createElement('div');
    card.className = 'art-card';

    const safeId = escapeHtml(id);
    const title = escapeHtml(item.title);
    const image = escapeHtml(safeImageUrl(item.image));
    const currentBid = Number.isInteger(item.currentBid) ? item.currentBid : 0;
    const buyPrice = Number.isInteger(item.buyPrice) ? item.buyPrice : null;

    const buyNowBtn = buyPrice
        ? `<button class="buy-btn" data-id="${safeId}" data-price="${buyPrice}" data-title="${title}">Instant Buy: ₹${buyPrice}</button>`
        : `<p class="auction-only">Auction Only</p>`;

    card.innerHTML = `
        <div class="img-container" data-full="${image}">
            <img src="${image}" alt="${title}">
            <div class="timer-overlay" id="timer-${safeId}">Loading...</div>
        </div>
        <div class="art-info">
            <h3 class="courier-prime-bold">${title}</h3>
            <div class="bid-status">
                <p>Current Bid: <span class="current-price" id="price-${safeId}">₹${currentBid}</span></p>
                <small>By: ${escapeHtml(item.topBidder || 'Initial Price')}</small>
            </div>
            <div class="bid-inputs">
                <input type="text" id="name-${safeId}" placeholder="Your Name" class="bid-input" maxlength="60" autocomplete="name">
                <input type="tel" id="phone-${safeId}" placeholder="Phone" class="bid-input" maxlength="20" autocomplete="tel">
                <input type="number" id="amt-${safeId}" placeholder="Min. ₹${currentBid + 1}" class="bid-input" min="${currentBid + 1}" step="1">
                <button class="bid-btn" data-id="${safeId}" data-current="${currentBid}">Place Bid</button>
            </div>
            <p class="bid-note"><small>Your name is shown publicly as the top bidder. Your phone number is visible only to the studio. See our <a href="privacy.html">Privacy Policy</a> and <a href="terms.html#auctions">Auction Terms</a>.</small></p>
            <hr>
            ${buyNowBtn}
        </div>
    `;
    artGrid.appendChild(card);
    runTimer(id, item.endTime);
}

const PHONE_PATTERN = /^[+0-9 -]{7,20}$/;

// 5. Global Click Handlers
document.addEventListener('click', async (e) => {

    // LIGHTBOX
    const imgBox = e.target.closest('.img-container[data-full]');
    if (imgBox) {
        const src = imgBox.getAttribute('data-full');
        if (src) window.openFullImage(src);
        return;
    }

    // BIDDING LOGIC
    if (e.target.classList.contains('bid-btn')) {
        const id = e.target.getAttribute('data-id');
        const currentBid = parseInt(e.target.getAttribute('data-current'), 10);
        const name = document.getElementById(`name-${id}`).value.trim();
        const phone = document.getElementById(`phone-${id}`).value.trim();
        const amount = parseInt(document.getElementById(`amt-${id}`).value, 10);

        if (!name || name.length > 60 || !PHONE_PATTERN.test(phone) || !Number.isInteger(amount) || amount <= currentBid) {
            alert("Please enter your name, a valid phone number, and a whole-number bid higher than ₹" + currentBid);
            return;
        }

        try {
            const user = await ensureSignedIn();
            const artRef = doc(db, "artworks", id);
            const bidRef = doc(db, "artworks", id, "bids", `${user.uid}_${amount}`);

            // The public listing shows only the name; the phone number is
            // stored in a sub-collection that only the studio can read.
            const batch = writeBatch(db);
            batch.update(artRef, {
                currentBid: amount,
                topBidder: name,
                topBidderUid: user.uid,
                lastBidAt: serverTimestamp()
            });
            batch.set(bidRef, {
                uid: user.uid,
                name: name,
                phone: phone,
                amount: amount,
                createdAt: serverTimestamp()
            });
            await batch.commit();
            alert("Bid Placed successfully!");
        } catch (err) {
            console.error(err);
            alert("Error: Bid rejected. Someone may have bid higher, or the auction may have ended.");
        }
    }

    // RAZORPAY LOGIC
    if (e.target.classList.contains('buy-btn')) {
        const id = e.target.getAttribute('data-id');
        const price = parseInt(e.target.getAttribute('data-price'), 10);
        const title = e.target.getAttribute('data-title');

        const options = {
            "key": RAZORPAY_KEY_ID,
            "amount": price * 100,
            "currency": "INR",
            "name": "Trunk Of Colors",
            "description": `Purchase: ${title}`,
            "handler": async function (response) {
                // A payment id from the browser is not proof of payment. Record
                // it for the studio to verify in Razorpay before the artwork is
                // marked as sold.
                try {
                    const user = await ensureSignedIn();
                    await addDoc(collection(db, "purchases"), {
                        artworkId: id,
                        paymentId: String(response.razorpay_payment_id || ""),
                        amount: price,
                        uid: user.uid,
                        status: "pending_verification",
                        createdAt: serverTimestamp()
                    });
                    alert("Payment received! We'll confirm your purchase once it is verified.");
                } catch (err) {
                    console.error("Purchase record failed:", err);
                    alert("Payment completed, but we couldn't record it. Please contact us with your payment ID.");
                }
            },
            "theme": { "color": "#2d5a27" }
        };
        const rzp = new Razorpay(options);
        rzp.open();
    }
});

startApp();
// --- 6. Lightbox & Modal Controls ---

// Function to open the modal
window.openFullImage = (src) => {
    const modal = document.getElementById("imgModal");
    const fullImg = document.getElementById("fullImg");
    if (modal && fullImg) {
        modal.style.display = "flex";
        fullImg.src = src;
        // Prevent background scrolling when image is open
        document.body.style.overflow = "hidden";
    }
};

// Function to close the modal
const closeModal = () => {
    const modal = document.getElementById("imgModal");
    modal.style.display = "none";
    // Re-enable scrolling
    document.body.style.overflow = "auto";
};

// 1. Listen for click on the 'X' button
document.querySelector('.close-modal').addEventListener('click', closeModal);

// 2. Listen for clicks outside the image (on the dark background)
window.addEventListener('click', (event) => {
    const modal = document.getElementById("imgModal");
    if (event.target === modal) {
        closeModal();
    }
});

// 3. Listen for the 'Escape' key
window.addEventListener('keydown', (event) => {
    if (event.key === "Escape") {
        closeModal();
    }
});