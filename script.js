const SERVICE_UUID = "6e400001-b5a3-f393-e0a9-e50e24dcca9e";
const RX_UUID = "6e400002-b5a3-f393-e0a9-e50e24dcca9e";
const TX_UUID = "6e400003-b5a3-f393-e0a9-e50e24dcca9e";
const DEVICE_NAME = "PicoW_Robot";

let bleDevice = null;
let bleServer = null;
let rxChar = null;
let txChar = null;
let notificationChar = null;
let activeCommand = "S";
let commandQueue = Promise.resolve();
let envChart = null;
let airChart = null;

const maxDataPoints = 10;
const labels = [];
const tempData = [];
const humData = [];
const airData = [];

const connectButton = document.getElementById("connect");
const connectionPill = document.getElementById("connection-pill");
const statusDot = document.getElementById("status-dot");
const statusText = document.getElementById("status-text");
const robot = document.getElementById("robot");
const commandButtons = document.querySelectorAll("[data-command]");

const movementClasses = [
    "moving-forward",
    "moving-backward",
    "turning-left",
    "turning-right"
];

const commandLabels = {
    F: "Moving forward",
    B: "Reversing",
    L: "Turning left",
    R: "Turning right",
    S: "Stopped"
};

window.addEventListener("load", initCharts);

connectButton.addEventListener("click", async () => {
    try {
        await connectRobot();
    } catch (error) {
        statusText.textContent = "Bluetooth connection failed.";
        console.error(error);
    }
});

commandButtons.forEach((button) => {
    const command = button.dataset.command;

    if (command === "S") {
        button.addEventListener("click", () => stopRobot(true));
        return;
    }

    button.addEventListener("pointerdown", (event) => {
        event.preventDefault();
        button.setPointerCapture(event.pointerId);
        sendMovement(command);
    });

    button.addEventListener("pointerup", stopRobot);
    button.addEventListener("pointercancel", stopRobot);
    button.addEventListener("lostpointercapture", stopRobot);
});

async function connectRobot() {
    if (bleDevice?.gatt?.connected && rxChar) {
        updateConnectionUI(true);
        return;
    }

    bleDevice = await navigator.bluetooth.requestDevice({
        filters: [{ name: DEVICE_NAME }],
        optionalServices: [SERVICE_UUID]
    });

    bleServer = await bleDevice.gatt.connect();
    const service = await bleServer.getPrimaryService(SERVICE_UUID);

    rxChar = await service.getCharacteristic(RX_UUID);

    try {
        txChar = await service.getCharacteristic(TX_UUID);

        if (notificationChar !== txChar) {
            txChar.addEventListener("characteristicvaluechanged", handleIncomingData);
            notificationChar = txChar;
        }

        await txChar.startNotifications();
    } catch (error) {
        console.warn("Sensor notifications are not available on this robot code.", error);
        txChar = null;
        notificationChar = null;
    }

    bleDevice.removeEventListener("gattserverdisconnected", handleDisconnected);
    bleDevice.addEventListener("gattserverdisconnected", handleDisconnected);

    updateConnectionUI(true);
}

function handleDisconnected() {
    bleServer = null;
    rxChar = null;
    txChar = null;
    notificationChar = null;
    activeCommand = "S";
    commandQueue = Promise.resolve();
    animateRobot("S");
    setActiveButton("S");
    updateConnectionUI(false);
}

function updateConnectionUI(isConnected) {
    connectButton.textContent = isConnected ? "CONNECTED" : "Connect to Robot";
    connectButton.classList.toggle("connected", isConnected);
    statusDot.classList.toggle("active", isConnected);
    connectionPill.textContent = isConnected ? "Connected" : "Not Connected";
    connectionPill.classList.toggle("connected", isConnected);
    statusText.textContent = "Stopped";
}

function initCharts() {
    if (typeof Chart === "undefined") {
        console.warn("Chart.js is not loaded. Sensor values will still update.");
        return;
    }

    envChart = new Chart(document.getElementById("envChart"), {
        type: "line",
        data: {
            labels,
            datasets: [
                {
                    label: "Temp",
                    data: tempData,
                    borderColor: "#ff6384",
                    backgroundColor: "rgba(255, 99, 132, 0.2)",
                    fill: true,
                    tension: 0.3,
                    pointRadius: 2
                },
                {
                    label: "Hum",
                    data: humData,
                    borderColor: "#36a2eb",
                    backgroundColor: "rgba(54, 162, 235, 0.2)",
                    fill: true,
                    tension: 0.3,
                    pointRadius: 2
                }
            ]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            scales: { x: { display: false } }
        }
    });

    airChart = new Chart(document.getElementById("airChart"), {
        type: "line",
        data: {
            labels,
            datasets: [
                {
                    label: "Air",
                    data: airData,
                    borderColor: "#4bc0c0",
                    backgroundColor: "rgba(75, 192, 192, 0.3)",
                    fill: true,
                    tension: 0.3,
                    pointRadius: 2
                }
            ]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            scales: { x: { display: false } }
        }
    });
}

function handleIncomingData(e) {
    const value = new TextDecoder().decode(e.target.value);
    const parts = value.split(",");

    let nT = document.getElementById("temp").innerText;
    let nH = document.getElementById("hum").innerText;
    let nA = document.getElementById("air").innerText;
    let safetyState = null;
    let safetyMessage = "";

    parts.forEach((part) => {
        if (part.startsWith("T:")) {
            nT = part.substring(2);
            document.getElementById("temp").innerText = nT;
        }

        if (part.startsWith("H:")) {
            nH = part.substring(2);
            document.getElementById("hum").innerText = nH;
        }

        if (part.startsWith("A:")) {
            nA = part.substring(2);
            document.getElementById("air").innerText = nA;
        }

        if (part.startsWith("SAFE:")) {
            safetyState = part.substring(5);
        }

        if (part.startsWith("MSG:")) {
            safetyMessage = part.substring(4);
        }
    });

    const tv = parseFloat(nT);
    const hv = parseFloat(nH);
    const av = parseFloat(nA);

    if ([tv, hv, av].every((num) => !Number.isNaN(num))) {
        if (safetyState !== null) {
            updateSafetyFromPico(safetyState === "1", safetyMessage);
        } else {
            updateSafety(tv, hv, av);
        }

        updateCharts(tv, hv, av);
    }
}

function updateCharts(t, h, a) {
    labels.push(new Date().toLocaleTimeString());
    tempData.push(t);
    humData.push(h);
    airData.push(a);

    if (labels.length > maxDataPoints) {
        labels.shift();
        tempData.shift();
        humData.shift();
        airData.shift();
    }

    envChart?.update("none");
    airChart?.update("none");
}

function updateSafety(t, h, a) {
    const tempLimit = 32;
    const humLimit = 80;
    const airLimit = 1000;

    const isDanger = t > tempLimit || h > humLimit || a > airLimit;
    const gLed = document.getElementById("led-green");
    const rLed = document.getElementById("led-red");
    const msg = document.getElementById("alert-msg");

    if (isDanger) {
        gLed.classList.remove("blinking");
        rLed.classList.add("blinking");

        if (t > tempLimit) {
            msg.innerText = "DANGER: High Temp!";
        } else if (h > humLimit) {
            msg.innerText = "DANGER: High Humidity!";
        } else if (a > airLimit) {
            msg.innerText = "DANGER: Smoke Detected!";
        }

        msg.classList.add("alert-danger");
    } else {
        gLed.classList.add("blinking");
        rLed.classList.remove("blinking");
        msg.innerText = "Status: Normal";
        msg.classList.remove("alert-danger");
    }
}

function updateSafetyFromPico(isDanger, message) {
    const gLed = document.getElementById("led-green");
    const rLed = document.getElementById("led-red");
    const msg = document.getElementById("alert-msg");

    if (isDanger) {
        gLed.classList.remove("blinking");
        rLed.classList.add("blinking");
        msg.innerText = message || "DANGER ALERT";
        msg.classList.add("alert-danger");
    } else {
        gLed.classList.add("blinking");
        rLed.classList.remove("blinking");
        msg.innerText = message || "Status: Normal";
        msg.classList.remove("alert-danger");
    }
}

function sendMovement(command) {
    activeCommand = command;
    handleCommand(command);
}

function stopRobot(forceSend = false) {
    if (activeCommand === "S" && !forceSend) {
        return;
    }

    activeCommand = "S";
    handleCommand("S");
}

async function handleCommand(command) {
    animateRobot(command);
    setActiveButton(command);
    statusText.textContent = commandLabels[command] || "Command sent";

    if (!rxChar) {
        return;
    }

    queueBleCommand(command);
}

function queueBleCommand(command) {
    commandQueue = commandQueue
        .catch(() => {})
        .then(() => writeBleCommand(command));
}

async function writeBleCommand(command) {
    if (!rxChar) {
        return;
    }

    try {
        await rxChar.writeValue(new TextEncoder().encode(command));
    } catch (error) {
        console.error(error);

        if (command === "S") {
            try {
                await new Promise((resolve) => setTimeout(resolve, 120));
                await rxChar.writeValue(new TextEncoder().encode("S"));
                return;
            } catch (retryError) {
                console.error(retryError);
            }
        }

        statusText.textContent = "Command failed. Reconnect and try again.";
    }
}

function animateRobot(command) {
    robot.classList.remove(...movementClasses);

    if (command === "F") {
        robot.classList.add("moving-forward");
    }

    if (command === "B") {
        robot.classList.add("moving-backward");
    }

    if (command === "L") {
        robot.classList.add("turning-left");
    }

    if (command === "R") {
        robot.classList.add("turning-right");
    }
}

function setActiveButton(command) {
    commandButtons.forEach((button) => {
        button.classList.toggle("active", button.dataset.command === command && command !== "S");
    });
}
