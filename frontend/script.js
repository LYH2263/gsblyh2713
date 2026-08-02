// Data Source from data.js
const words = typeof wordsData !== 'undefined' ? wordsData : [];
const quizQuestions = typeof quizQuestionsData !== 'undefined' ? quizQuestionsData : [];

// State Management
let currentWordIndex = 0;
let currentQuizIndex = 0;
let score = 0; // Global total score (optional to keep or remove)
let currentGroupScore = 0; // Track score for the current group
let totalScore = 0; // Cross-group cumulative score (§4.2.4 / §4.2.5) — committed groups only
let userAnswers = {}; // Track answers: { [index]: { points: number, selectedIndex: number } }
let currentUtterance = null;
const QUESTIONS_PER_GROUP = 5;

// DOM Elements
const navBtns = document.querySelectorAll('.nav-btn');
const sections = document.querySelectorAll('section');

// Navigation Logic
navBtns.forEach(btn => {
    btn.addEventListener('click', () => {
        // Update Buttons
        navBtns.forEach(b => b.classList.remove('active'));
        btn.classList.add('active');

        // Update Sections
        const targetId = btn.dataset.target;
        sections.forEach(sec => {
            sec.classList.add('hidden-section');
            sec.classList.remove('active-section');
        });
        
        const targetSection = document.getElementById(targetId);
        targetSection.classList.remove('hidden-section');
        targetSection.classList.add('active-section');
    });
});

// --- Word of the Day Logic ---
const wordDisplay = {
    word: document.getElementById('daily-word'),
    pron: document.getElementById('daily-pron'),
    meaning: document.getElementById('daily-meaning'),
    example: document.getElementById('daily-example'),
    cn: document.getElementById('daily-example-cn')
};

function loadWord(index) {
    if (words.length === 0) return;
    const data = words[index];
    wordDisplay.word.textContent = data.word;
    wordDisplay.pron.textContent = data.pron;
    wordDisplay.meaning.textContent = data.meaning;
    wordDisplay.example.textContent = data.example;
    wordDisplay.cn.textContent = data.cn;
}

document.getElementById('next-word-btn').addEventListener('click', () => {
    if (words.length === 0) return;
    currentWordIndex = (currentWordIndex + 1) % words.length;
    loadWord(currentWordIndex);
});

// Ensure voices are loaded (Chrome quirk)
window.speechSynthesis.onvoiceschanged = () => {
    window.speechSynthesis.getVoices();
};

document.getElementById('word-audio').addEventListener('click', () => {
    if (words.length === 0) return;
    const text = words[currentWordIndex].word;
    const audioBtn = document.getElementById('word-audio');

    // Visual feedback
    audioBtn.style.transform = "scale(0.95)";
    setTimeout(() => audioBtn.style.transform = "scale(1)", 200);

    console.log("Audio button clicked for:", text);

    // Strategy: Try Youdao API -> Fallback to Local TTS
    const playNetworkAudio = () => {
        return new Promise((resolve, reject) => {
            const audioUrl = `https://dict.youdao.com/dictvoice?audio=${encodeURIComponent(text)}&type=1`;
            const audio = new Audio(audioUrl);
            
            audio.oncanplaythrough = () => {
                audio.play().then(resolve).catch(reject);
            };
            
            audio.onerror = (e) => {
                reject(new Error("Network audio load failed"));
            };

            // Trigger load
            audio.load();
            
            // Timeout safety
            setTimeout(() => reject(new Error("Network timeout")), 3000);
        });
    };

    playNetworkAudio().catch(err => {
        console.warn("Network audio failed/timeout, switching to local TTS:", err);
        speakLocal(text);
    });
});

function speakLocal(text) {
    if (!window.speechSynthesis) {
        alert("您的浏览器不支持语音播放，且网络音频连接失败。");
        return;
    }
    
    // Function to execute speak with loaded voices
    const doSpeak = () => {
        window.speechSynthesis.cancel(); // Cancel any ongoing speech

        setTimeout(() => {
            const utterance = new SpeechSynthesisUtterance(text);
            let voices = window.speechSynthesis.getVoices();
            
            // Priority:
            // 1. Microsoft English voices (usually local on Windows)
            // 2. Any voice marked as 'localService' (offline) and English
            // 3. Non-Google English voices (to avoid network dependency)
            // 4. Any English voice
            
            let selectedVoice = voices.find(v => v.name.includes('Microsoft') && (v.name.includes('English') || v.lang.startsWith('en')));
            
            if (!selectedVoice) {
                selectedVoice = voices.find(v => v.lang.startsWith('en') && v.localService);
            }
            
            if (!selectedVoice) {
                selectedVoice = voices.find(v => v.lang.startsWith('en') && !v.name.includes('Google'));
            }
            
            if (!selectedVoice) {
                selectedVoice = voices.find(v => v.lang.startsWith('en'));
            }

            if (selectedVoice) {
                console.log(`Using voice: ${selectedVoice.name} (Local: ${selectedVoice.localService})`);
                utterance.voice = selectedVoice;
                utterance.lang = selectedVoice.lang;
            } else {
                console.warn("No specific English voice found, using default.");
                utterance.lang = 'en-US';
            }
            
            utterance.rate = 0.8; // Slightly slower for clarity

            utterance.onerror = (event) => {
                // Ignore 'interrupted' errors which happen frequently when switching or cancelling
                if (event.error === 'interrupted') {
                    console.log("Local TTS interrupted (harmless).");
                    return;
                }
                console.error("Local TTS Error:", event);
            };

            try {
                window.speechSynthesis.speak(utterance);
            } catch (e) {
                console.error("speechSynthesis.speak threw error:", e);
            }
        }, 50); // Small delay to ensure cancel() takes effect
    };

    // Ensure voices are loaded
    if (window.speechSynthesis.getVoices().length === 0) {
        console.log("Voices not loaded yet, waiting for onvoiceschanged...");
        window.speechSynthesis.onvoiceschanged = () => {
            window.speechSynthesis.onvoiceschanged = null; // Run once
            doSpeak();
        };
        // Fallback if event never fires (timeout)
        setTimeout(() => {
            if (window.speechSynthesis.getVoices().length === 0) {
                console.warn("Voices loading timed out, trying anyway.");
            }
            doSpeak();
        }, 1000);
    } else {
        doSpeak();
    }
}

// --- Quiz Logic ---
const quizContainer = document.getElementById('quiz-container');
const questionText = document.getElementById('question-text');
const optionsContainer = document.getElementById('options-container');
const scoreDisplay = document.getElementById('score');
const totalScoreDisplay = document.getElementById('total-score');
const progressBar = document.getElementById('quiz-progress');
const groupProgress = document.getElementById('group-progress');
const feedback = document.getElementById('quiz-feedback');
const nextQuestionBtn = document.getElementById('next-question-btn');

// Render the top score area: current-group score + cross-group cumulative (§4.2.4/§4.2.5).
// Cumulative shown = totalScore (committed groups) + currentGroupScore (current group live).
function updateScoreDisplay() {
    scoreDisplay.textContent = currentGroupScore;
    if (totalScoreDisplay) {
        totalScoreDisplay.textContent = totalScore + currentGroupScore;
    }
}

function loadQuiz(index) {
    if (quizQuestions.length === 0) return;
    // Safety Check for Index
    if (index < 0 || index >= quizQuestions.length) {
        console.error("Invalid quiz index:", index);
        return;
    }

    // Restore Quiz UI if it was replaced by completion screen
    if (!document.getElementById('question-text')) {
        quizContainer.innerHTML = `
            <p class="question" id="question-text"></p>
            <div class="options-grid" id="options-container"></div>
            <div style="margin-top: 20px; display: flex; gap: 10px; justify-content: center;">
                <div id="prev-question-btn" class="action-btn secondary hidden" role="button" tabindex="0">上一题</div>
                <div id="next-question-btn" class="action-btn hidden" role="button" tabindex="0">下一题</div>
            </div>
        `;
    }
    
    // Re-query elements
    const currentQuestionText = document.getElementById('question-text');
    const currentOptionsContainer = document.getElementById('options-container');
    const prevQuestionBtn = document.getElementById('prev-question-btn');
    const nextBtn = document.getElementById('next-question-btn');
    
    const data = quizQuestions[index];
    if (!data) {
        console.error("Quiz data missing for index:", index);
        return;
    }

    currentQuestionText.textContent = `${index + 1}. ${data.question}`;
    currentOptionsContainer.innerHTML = '';
    feedback.textContent = '';
    feedback.className = 'feedback hidden';
    
    // Restore previous answer state
    const savedAnswer = userAnswers[index];
    const isAnswered = savedAnswer !== undefined;

    // Handle Navigation Buttons
    if (nextBtn) {
        // Determine button text based on position
        const isGroupEnd = (index + 1) % QUESTIONS_PER_GROUP === 0;
        const isFinalEnd = (index + 1) === quizQuestions.length;

        if (isGroupEnd || isFinalEnd) {
            nextBtn.textContent = "查看本组结果";
        } else {
            nextBtn.textContent = "下一题";
        }

        // Visibility Rule: Only show Next if answered (or if it's a review of an answered question)
        if (isAnswered) {
            nextBtn.classList.remove('hidden');
        } else {
            nextBtn.classList.add('hidden');
        }
        
        nextBtn.onclick = handleNextClick;
    }
    
    // Show Previous button if not the first in group
    const isGroupStart = index % QUESTIONS_PER_GROUP === 0;
    if (prevQuestionBtn) {
        if (!isGroupStart) {
            prevQuestionBtn.classList.remove('hidden');
            prevQuestionBtn.onclick = () => {
                currentQuizIndex--;
                loadQuiz(currentQuizIndex);
            };
        } else {
            prevQuestionBtn.classList.add('hidden');
        }
    }

    // Update progress (per group)
    // Calculate 1-based index within the group (1 to 5)
    const currentInGroup = (index % QUESTIONS_PER_GROUP) + 1;
    const progress = (currentInGroup / QUESTIONS_PER_GROUP) * 100;
    progressBar.style.width = `${progress}%`;

    // Group progress caption: 本组进度：k/5 (ED-2026-0410)
    if (groupProgress) {
        groupProgress.textContent = `本组进度：${currentInGroup}/${QUESTIONS_PER_GROUP}`;
    }

    // Keep top score area in sync when navigating (ED-2026-0420)
    updateScoreDisplay();

    data.options.forEach((opt, i) => {
        const btn = document.createElement('div');
        btn.className = 'option-btn';
        btn.textContent = opt;
        btn.setAttribute('role', 'button');
        btn.setAttribute('tabindex', '0');
        
        // Add keyboard support for accessibility
        btn.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                btn.click();
            }
        });
        
        // If already answered, restore visual state
        if (isAnswered) {
            if (i === savedAnswer.selectedIndex) {
                // If they chose this, mark it (correct or wrong)
                if (savedAnswer.points > 0) {
                     btn.classList.add('correct');
                } else {
                     btn.classList.add('wrong');
                }
            }
            // Always show correct answer if they got it wrong? 
            // handleAnswer logic shows correct one if wrong.
            // Let's replicate that logic:
            if (savedAnswer.points === 0 && i === data.correct) {
                btn.classList.add('correct');
            }
            
            btn.disabled = true; // Prevent changing answer on review? 
            // User said "Review Group" -> "Restart Group". 
            // But if just clicking "Prev", maybe they want to see what they did.
            // If they want to MODIFY, they should restart?
            // User: "可以复习本组重新测试" (Restart Group).
            // User: "这一题没答完，不能下一题" (Strict flow).
            // If I go back, I see my result. I shouldn't be able to change it easily unless I restart group?
            // If I allow change, I must re-enable buttons and hide Next until answered again.
            // But simple approach: Once answered, it's locked until "Restart Group".
        } else {
            btn.onclick = () => handleAnswer(i, data.correct, btn);
        }
        
        currentOptionsContainer.appendChild(btn);
    });
    
    if (isAnswered) {
        // Restore feedback
         if (savedAnswer.points > 0) {
            feedback.textContent = "回答正确！真棒！";
            feedback.className = 'feedback';
            feedback.style.color = 'var(--success)';
        } else {
            feedback.textContent = "哎呀！答错了。";
            feedback.className = 'feedback';
            feedback.style.color = 'var(--error)';
        }
    }
}

function handleNextClick() {
    const nextBtn = document.getElementById('next-question-btn');
    if (nextBtn.textContent === "查看本组结果") {
        const groupStartIndex = currentQuizIndex - (currentQuizIndex % QUESTIONS_PER_GROUP);
        showGroupSummary(groupStartIndex);
        return;
    }

    currentQuizIndex++;
    if (currentQuizIndex < quizQuestions.length) {
        loadQuiz(currentQuizIndex);
    } else {
        showFinalSummary();
    }
}

function handleAnswer(selectedIndex, correctIndex, btnElement) {
    // Answer-lock guard (§4.2.2): once this question is answered it cannot be changed.
    // Short-circuits both mouse click and keyboard activation on re-entry.
    if (userAnswers[currentQuizIndex] !== undefined) return;

    // Lock all options for real: div[role=button] ignores the `disabled` attribute,
    // so we detach the click handlers (and keep disabled only for styling hooks).
    const currentOptionsContainer = document.getElementById('options-container');
    const allBtns = currentOptionsContainer.querySelectorAll('.option-btn');
    allBtns.forEach(b => {
        b.onclick = null;
        b.disabled = true;
    });

    // Calculate points (20 points per question for 5 questions = 100 total)
    let points = 0;
    if (selectedIndex === correctIndex) {
        btnElement.classList.add('correct');
        points = 20;
        feedback.textContent = "回答正确！真棒！";
        feedback.className = 'feedback';
        feedback.style.color = 'var(--success)';
    } else {
        btnElement.classList.add('wrong');
        allBtns[correctIndex].classList.add('correct');
        feedback.textContent = "哎呀！答错了。";
        feedback.className = 'feedback';
        feedback.style.color = 'var(--error)';
    }

    // Update Score Logic — first answer only (guard above prevents re-scoring).
    currentGroupScore = currentGroupScore + points;
    updateScoreDisplay();

    // Save answer state
    userAnswers[currentQuizIndex] = {
        points: points,
        selectedIndex: selectedIndex
    };
    
    // Check if this is the last question of the group
    const isGroupEnd = (currentQuizIndex + 1) % QUESTIONS_PER_GROUP === 0;
    const isFinalEnd = (currentQuizIndex + 1) === quizQuestions.length;
    
    const nextBtn = document.getElementById('next-question-btn');
    if (isGroupEnd || isFinalEnd) {
        nextBtn.textContent = "查看本组结果";
    } else {
        nextBtn.textContent = "下一题";
    }
    
    nextBtn.classList.remove('hidden');
}

function showGroupSummary(groupStartIndex) {
    const groupEndIndex = Math.min(groupStartIndex + QUESTIONS_PER_GROUP, quizQuestions.length);

    // Collect wrong-answer question numbers (1-based global index) for this group (ED-2026-0420)
    const wrongNumbers = [];
    for (let i = groupStartIndex; i < groupEndIndex; i++) {
        const ans = userAnswers[i];
        if (ans && ans.points === 0) {
            wrongNumbers.push(i + 1);
        }
    }
    const wrongLine = wrongNumbers.length > 0
        ? `本组答错题号：${wrongNumbers.join('、')}`
        : `本组全对`;

    quizContainer.innerHTML = `
        <div style="text-align: center; padding: 20px;">
            <h3>本组学习完成!</h3>
            <p>已完成第 ${groupStartIndex + 1} 到 ${groupEndIndex} 题</p>
            <p style="font-size: 1.5rem; margin: 15px 0;">当前得分: ${currentGroupScore}</p>
            <p style="margin: 10px 0; color: var(--text-secondary);">${wrongLine}</p>
            <div style="margin-top: 20px; display: flex; gap: 10px; justify-content: center;">
                <div class="action-btn secondary" onclick="restartGroup(${groupStartIndex})" role="button" tabindex="0">复习本组</div>
                <div class="action-btn" onclick="startNextGroup(${groupEndIndex})" role="button" tabindex="0">下一组</div>
            </div>
        </div>
    `;
    
    // Hide buttons as they are destroyed/recreated inside quizContainer
    const nextBtn = document.getElementById('next-question-btn');
    if (nextBtn) nextBtn.classList.add('hidden');
    
    const prevBtn = document.getElementById('prev-question-btn');
    if (prevBtn) prevBtn.classList.add('hidden');
    
    feedback.className = 'feedback hidden';
}

function showFinalSummary() {
    quizContainer.innerHTML = `
        <div style="text-align: center; padding: 20px;">
            <h3>测验全部完成!</h3>
            <p style="font-size: 3rem; margin: 20px 0;">🎉</p>
            <p>最终得分: ${totalScore}</p>
            <div class="action-btn" onclick="location.reload()" role="button" tabindex="0">再来一次</div>
        </div>
    `;
    
    const nextBtn = document.getElementById('next-question-btn');
    if (nextBtn) nextBtn.classList.add('hidden');
    
    const prevBtn = document.getElementById('prev-question-btn');
    if (prevBtn) prevBtn.classList.add('hidden');

    progressBar.style.width = '100%';
}

// Global functions for inline onclick handlers
window.restartGroup = (startIndex) => {
    // Reset only the current group (§4.2.3): its live contribution disappears from the
    // cumulative because totalScore holds committed groups only — history stays intact.
    currentGroupScore = 0;
    // Clear answers for this group
    for (let i = startIndex; i < startIndex + QUESTIONS_PER_GROUP; i++) {
        delete userAnswers[i];
    }
    updateScoreDisplay();
    
    currentQuizIndex = startIndex;
    loadQuiz(currentQuizIndex);
};

window.startNextGroup = (nextIndex) => {
    // Commit the finished group into the cross-group cumulative total (§4.2.4)
    // BEFORE zeroing the per-group score, so history is never discarded.
    totalScore += currentGroupScore;

    // Reset score for the new group
    currentGroupScore = 0;
    updateScoreDisplay();
    
    currentQuizIndex = nextIndex;
    if (currentQuizIndex < quizQuestions.length) {
        loadQuiz(currentQuizIndex);
    } else {
        showFinalSummary();
    }
};

// Initialize
if (words.length > 0) loadWord(0);
if (quizQuestions.length > 0) loadQuiz(0);