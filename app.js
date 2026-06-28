/*
    FaceID Attendance - Core Logic
    Built with face-api.js
*/

const MODEL_URL = 'https://raw.githubusercontent.com/vladmandic/face-api/master/model/';

// State Management
let studentData = JSON.parse(localStorage.getItem('faceid_students')) || [];
let attendanceLogs = JSON.parse(localStorage.getItem('faceid_logs')) || [];
let faceMatcher = null;
let isModelsLoaded = false;
let scannerInterval = null;

// DOM Elements
const video = document.getElementById('video');
const videoEnroll = document.getElementById('video-enroll');
const navButtons = document.querySelectorAll('.nav-links button');
const views = document.querySelectorAll('.view');
const scannerStatus = document.getElementById('scanner-status');
const recognizedName = document.getElementById('recognized-name');
const recognitionResult = document.getElementById('recognition-result');
const logsBody = document.getElementById('logs-body');
const emptyLogs = document.getElementById('empty-logs');
const studentsBody = document.getElementById('students-body');
const emptyStudents = document.getElementById('empty-students');
const toast = document.getElementById('toast');

// Navigation
navButtons.forEach(btn => {
    btn.addEventListener('click', () => {
        const targetView = btn.id.replace('nav-', 'view-');
        
        navButtons.forEach(b => b.classList.remove('active'));
        btn.classList.add('active');

        views.forEach(v => v.classList.remove('active'));
        document.getElementById(targetView).classList.add('active');

        handleViewChange(targetView);
    });
});

async function handleViewChange(viewId) {
    stopScanner();
    stopStream(video.srcObject);
    stopStream(videoEnroll.srcObject);

    if (viewId === 'view-scanner') {
        startCamera(video);
        if (isModelsLoaded) startScanner();
    } else if (viewId === 'view-enroll') {
        startCamera(videoEnroll);
    } else if (viewId === 'view-students') {
        renderStudents();
    } else if (viewId === 'view-dashboard') {
        renderLogs();
    }
}

// Camera Management
async function startCamera(videoElement) {
    try {
        const stream = await navigator.mediaDevices.getUserMedia({ 
            video: { width: 640, height: 480, facingMode: 'user' } 
        });
        videoElement.srcObject = stream;
    } catch (err) {
        showToast('Camera Error: Please allow permissions.');
        console.error(err);
    }
}

function stopStream(stream) {
    if (stream) {
        stream.getTracks().forEach(track => track.stop());
    }
}

// Model Loading
async function loadModels() {
    scannerStatus.innerText = "Loading AI Models...";
    try {
        await Promise.all([
            faceapi.nets.tinyFaceDetector.loadFromUri(MODEL_URL),
            faceapi.nets.faceLandmark68Net.loadFromUri(MODEL_URL),
            faceapi.nets.faceRecognitionNet.loadFromUri(MODEL_URL)
        ]);
        isModelsLoaded = true;
        scannerStatus.innerText = "Models Loaded. Initializing...";
        updateFaceMatcher();
        if (document.getElementById('view-scanner').classList.contains('active')) {
            startScanner();
        }
    } catch (err) {
        scannerStatus.innerText = "Error loading models.";
        console.error(err);
    }
}

// Face Matcher Update
function updateFaceMatcher() {
    if (studentData.length === 0) {
        faceMatcher = null;
        return;
    }

    const labeledDescriptors = studentData.map(student => {
        // Convert stored array back to Float32Array
        const descriptors = student.descriptors.map(d => new Float32Array(d));
        return new faceapi.LabeledFaceDescriptors(student.name, descriptors);
    });

    faceMatcher = new faceapi.FaceMatcher(labeledDescriptors, 0.6);
}

// Scanner Logic
function startScanner() {
    if (scannerInterval) clearInterval(scannerInterval);
    
    scannerStatus.innerText = "Scanning...";
    
    const canvas = document.getElementById('overlay');
    const displaySize = { width: video.clientWidth, height: video.clientHeight };
    faceapi.matchDimensions(canvas, displaySize);

    scannerInterval = setInterval(async () => {
        if (!isModelsLoaded) return;

        const detections = await faceapi.detectAllFaces(video, new faceapi.TinyFaceDetectorOptions())
            .withFaceLandmarks()
            .withFaceDescriptors();

        const resizedDetections = faceapi.resizeResults(detections, displaySize);
        canvas.getContext('2d').clearRect(0, 0, canvas.width, canvas.height);
        
        // Draw detections
        // faceapi.draw.drawDetections(canvas, resizedDetections);

        if (faceMatcher && detections.length > 0) {
            const results = resizedDetections.map(d => faceMatcher.findBestMatch(d.descriptor));
            
            results.forEach((result, i) => {
                const { label, distance } = result;
                if (label !== 'unknown') {
                    handleMatchingSuccess(label);
                } else {
                    recognitionResult.classList.add('hidden');
                }
                
                // Draw custom box and label
                const box = resizedDetections[i].detection.box;
                const drawBox = new faceapi.draw.DrawBox(box, { label: result.toString() });
                drawBox.draw(canvas);
            });
        }
    }, 500);
}

function stopScanner() {
    if (scannerInterval) clearInterval(scannerInterval);
    const canvas = document.getElementById('overlay');
    if (canvas) canvas.getContext('2d').clearRect(0, 0, canvas.width, canvas.height);
    recognitionResult.classList.add('hidden');
}

let lastToastTime = {}; // To prevent spamming notifications

function handleMatchingSuccess(name) {
    recognizedName.innerText = name;
    recognitionResult.classList.remove('hidden');

    const todayStr = new Date().toLocaleDateString();
    
    // Check if attendance is already logged today for this student
    const alreadyLoggedToday = attendanceLogs.some(log => log.name === name && log.date === todayStr);

    const now = Date.now();
    if (alreadyLoggedToday) {
        // Limit warning toasts to once every 1 minute per student to prevent spamming
        if (!lastToastTime[name] || now - lastToastTime[name] > 60000) {
            showToast(`${name}'s attendance is already marked for today.`);
            lastToastTime[name] = now;
        }
        return;
    }

    logAttendance(name);
    lastToastTime[name] = now;
    showToast(`Attendance marked for ${name}`);
}

// Enrollment
document.getElementById('btn-capture').addEventListener('click', async () => {
    const name = document.getElementById('student-name').value.trim();
    if (!name) {
        showToast("Please enter student name.");
        return;
    }

    const detections = await faceapi.detectSingleFace(videoEnroll, new faceapi.TinyFaceDetectorOptions())
        .withFaceLandmarks()
        .withFaceDescriptor();

    if (!detections) {
        showToast("No face detected. Try again.");
        return;
    }

    // Save student
    const student = {
        name: name,
        descriptors: [Array.from(detections.descriptor)] 
    };

    studentData.push(student);
    localStorage.setItem('faceid_students', JSON.stringify(studentData));
    
    updateFaceMatcher();
    showToast(`Successfully enrolled ${name}!`);
    document.getElementById('student-name').value = "";
});

// Logs Management
function logAttendance(name) {
    const now = new Date();
    const entry = {
        name: name,
        time: now.toLocaleTimeString(),
        date: now.toLocaleDateString(),
        status: 'Present'
    };

    attendanceLogs.unshift(entry);
    localStorage.setItem('faceid_logs', JSON.stringify(attendanceLogs));
}

function renderLogs() {
    logsBody.innerHTML = "";
    if (attendanceLogs.length === 0) {
        emptyLogs.classList.remove('hidden');
        return;
    }

    emptyLogs.classList.add('hidden');
    attendanceLogs.forEach(log => {
        const tr = document.createElement('tr');
        tr.innerHTML = `
            <td>${log.name}</td>
            <td>${log.time}</td>
            <td>${log.date}</td>
            <td><span class="status-label">${log.status}</span></td>
        `;
        logsBody.appendChild(tr);
    });
}

document.getElementById('btn-clear-logs').addEventListener('click', () => {
    if (confirm("Are you sure you want to clear all logs?")) {
        attendanceLogs = [];
        localStorage.removeItem('faceid_logs');
        renderLogs();
        showToast("Logs cleared.");
    }
});

// Excel Export Logic
function exportLogsToExcel() {
    if (typeof XLSX === 'undefined') {
        showToast("Error: Excel library not loaded.");
        return;
    }

    if (attendanceLogs.length === 0) {
        showToast("No attendance logs to export.");
        return;
    }

    try {
        const wb = XLSX.utils.book_new();
        
        // Map logs to friendly column headers
        const formattedData = attendanceLogs.map(log => ({
            'Student Name': log.name,
            'Time': log.time,
            'Date': log.date,
            'Status': log.status
        }));
        
        const ws = XLSX.utils.json_to_sheet(formattedData);

        // Adjust column widths automatically
        ws['!cols'] = [
            { wch: 25 }, // Student Name
            { wch: 15 }, // Time
            { wch: 15 }, // Date
            { wch: 15 }  // Status
        ];

        XLSX.utils.book_append_sheet(wb, ws, "Attendance Logs");

        const dateStr = new Date().toISOString().slice(0, 10);
        XLSX.writeFile(wb, `Attendance_Records_${dateStr}.xlsx`);
        showToast("Excel sheet downloaded!");
    } catch (error) {
        console.error("Export to Excel failed:", error);
        showToast("Failed to export Excel.");
    }
}

document.getElementById('btn-export-excel').addEventListener('click', exportLogsToExcel);

// Students Directory Rendering and Deletion
function renderStudents() {
    studentsBody.innerHTML = "";
    if (studentData.length === 0) {
        emptyStudents.classList.remove('hidden');
        return;
    }

    emptyStudents.classList.add('hidden');
    studentData.forEach(student => {
        const tr = document.createElement('tr');
        tr.innerHTML = `
            <td>${student.name}</td>
            <td>
                <button class="btn-danger btn-delete-student" data-name="${student.name}">
                    🗑️ Remove
                </button>
            </td>
        `;
        studentsBody.appendChild(tr);
    });

    // Event listeners for delete buttons
    document.querySelectorAll('.btn-delete-student').forEach(btn => {
        btn.addEventListener('click', () => {
            const name = btn.getAttribute('data-name');
            removeStudent(name);
        });
    });
}

function removeStudent(name) {
    if (confirm(`Are you sure you want to remove student "${name}"? This will also delete their registered FaceID model.`)) {
        studentData = studentData.filter(student => student.name !== name);
        localStorage.setItem('faceid_students', JSON.stringify(studentData));
        updateFaceMatcher();
        renderStudents();
        showToast(`Removed student ${name}`);
    }
}

// Toast Helper
function showToast(msg) {
    toast.innerText = msg;
    toast.classList.remove('hidden');
    setTimeout(() => {
        toast.classList.add('hidden');
    }, 3000);
}

// Initialization
window.onload = () => {
    loadModels();
    startCamera(video);
    renderLogs();
};
